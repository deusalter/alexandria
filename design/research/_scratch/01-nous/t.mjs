// --- snippets under test (as they will appear in the dossier) ---
function bayer(n) {
  let m = [[0]];
  for (let i = 0; i < n; i++) {
    const s = m.length, r = Array.from({ length: s * 2 }, () => new Array(s * 2));
    for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
      const v = 4 * m[y][x];
      r[y][x] = v; r[y][x + s] = v + 2; r[y + s][x] = v + 3; r[y + s][x + s] = v + 1;
    }
    m = r;
  }
  return m;
}
const KERNELS = {
  floydSteinberg: { div: 16, k: [[1,0,7], [-1,1,3], [0,1,5], [1,1,1]] },
  atkinson:       { div: 8,  k: [[1,0,1], [2,0,1], [-1,1,1], [0,1,1], [1,1,1], [0,2,1]] },
  jarvis:         { div: 48, k: [[1,0,7],[2,0,5],[-2,1,3],[-1,1,5],[0,1,7],[1,1,5],[2,1,3],[-2,2,1],[-1,2,3],[0,2,5],[1,2,3],[2,2,1]] },
  sierraLite:     { div: 4,  k: [[1,0,2], [-1,1,1], [0,1,1]] },
};
function errorDiffuse(lum, w, h, kernel = KERNELS.atkinson, serpentine = true) {
  const buf = Float32Array.from(lum), out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const rev = serpentine && (y & 1), dx = rev ? -1 : 1;
    for (let x = rev ? w - 1 : 0; x >= 0 && x < w; x += dx) {
      const i = y * w + x, on = buf[i] >= 0.5 ? 1 : 0, err = (buf[i] - on) / kernel.div;
      out[i] = on;
      for (const [kx, ky, kw] of kernel.k) {
        const xx = x + kx * dx, yy = y + ky;
        if (xx >= 0 && xx < w && yy < h) buf[yy * w + xx] += err * kw;
      }
    }
  }
  return out;
}
function blueNoise(n = 64, sigma = 1.9, seed = 1) {
  const N = n * n, rank = new Float32Array(N).fill(-1), energy = new Float32Array(N);
  let s = seed >>> 0; const rnd = () => (s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32;
  for (let i = 0; i < N; i++) energy[i] = rnd() * 1e-6;
  const R = Math.ceil(sigma * 4), kern = [];
  for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++)
    kern.push([dx, dy, Math.exp(-(dx * dx + dy * dy) / (2 * sigma * sigma))]);
  let next = Math.floor(rnd() * N);
  for (let r = 0; r < N; r++) {
    rank[next] = r / N;
    const px = next % n, py = (next / n) | 0;
    for (const [dx, dy, k] of kern) energy[((py + dy + n) % n) * n + ((px + dx + n) % n)] += k;
    let best = Infinity;
    for (let i = 0; i < N; i++) if (rank[i] < 0 && energy[i] < best) { best = energy[i]; next = i; }
  }
  return rank;
}
// --- tests ---
const b2 = bayer(2), b3 = bayer(3);
console.log('4x4'); b2.forEach(r => console.log(r.map(v => String(v).padStart(2)).join(' ')));
console.log('8x8'); b3.forEach(r => console.log(r.map(v => String(v).padStart(2)).join(' ')));
// bit trick (GLSL ES 3.00 version)
const bit = (x, y, lv) => { let v = 0; for (let i = 0; i < lv; i++) { v = (v << 2) | (((x ^ y) & 1) << 1) | (y & 1); x >>= 1; y >>= 1; } return v; };
let ok = true; for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) if (bit(x, y, 3) !== b3[y][x]) ok = false;
for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) if (bit(x, y, 2) !== b2[y][x]) ok = false;
console.log('bit trick matches:', ok);
// float trick (GLSL ES 1.00 version)
const fract = v => v - Math.floor(v);
const bayer2 = (x, y) => { x = Math.floor(x); y = Math.floor(y); return fract(x / 2 + y * y * 0.75); };
const bayer4 = (x, y) => bayer2(.5 * x, .5 * y) * .25 + bayer2(x, y);
const bayer8 = (x, y) => bayer4(.5 * x, .5 * y) * .25 + bayer2(x, y);
let ok2 = true; for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) if (Math.abs(bayer8(x, y) * 64 - b3[y][x]) > 1e-6) ok2 = false;
for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) if (Math.abs(bayer4(x, y) * 16 - b2[y][x]) > 1e-6) ok2 = false;
console.log('float trick matches:', ok2);
// error diffusion mean preservation on a flat field + gradient
const w = 256, h = 64, g = new Float32Array(w * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) g[y * w + x] = x / (w - 1);
for (const [name, k] of Object.entries(KERNELS)) {
  const o = errorDiffuse(g, w, h, k); let m = 0; for (const v of o) m += v; 
  const sum = k.k.reduce((a, e) => a + e[2], 0);
  console.log(name, 'kernel sum/div', sum + '/' + k.div, 'mean out', (m / o.length).toFixed(4), '(in 0.5)');
}
// blue noise: permutation + spectrum
console.time('blueNoise64'); const bn = blueNoise(64); console.timeEnd('blueNoise64');
const set = new Set(Array.from(bn, v => Math.round(v * 4096))); console.log('unique ranks', set.size, 'min', Math.min(...bn), 'max', Math.max(...bn));
const power = (arr, n, fx, fy) => { let re = 0, im = 0; for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const a = -2 * Math.PI * (fx * x + fy * y) / n, v = (arr[y * n + x] >= 0.5 ? 1 : 0) - 0.5; re += v * Math.cos(a); im += v * Math.sin(a); } return (re * re + im * im) / (n * n); };
const white = Float32Array.from({ length: 4096 }, Math.random);
const band = (arr, lo, hi) => { let s = 0, c = 0; for (let fy = -hi; fy <= hi; fy++) for (let fx = -hi; fx <= hi; fx++) { const r = Math.hypot(fx, fy); if (r >= lo && r < hi) { s += power(arr, 64, fx, fy); c++; } } return s / c; };
console.log('low-freq power (r 1-6): blue', band(bn, 1, 6).toFixed(4), 'white', band(white, 1, 6).toFixed(4));
console.log('high-freq power (r 20-30): blue', band(bn, 20, 30).toFixed(4), 'white', band(white, 20, 30).toFixed(4));
// contrast ratios for proposed palettes
const lin = c => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const L = hex => { const n = parseInt(hex.slice(1), 16); return 0.2126 * lin(n >> 16) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255); };
const cr = (a, b) => { const x = L(a), y = L(b); return ((Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)).toFixed(2); };
const pairs = { 'P1 body': ['#1C1F2E', '#F4F1E8'], 'P1 ultram on paper': ['#1A2BD9', '#F4F1E8'], 'P1 verm on paper': ['#FF4B1F', '#F4F1E8'], 'P1 quiet': ['#6E7388', '#F4F1E8'],
  'P2 body': ['#D4CDB9', '#101312'], 'P2 amber': ['#FFB000', '#101312'], 'P2 green': ['#39FF88', '#101312'], 'P2 quiet': ['#7C877F', '#101312'],
  'P3 body': ['#26221E', '#EFEAD8'], 'P3 pink': ['#FF48B0', '#EFEAD8'], 'P3 teal': ['#00838A', '#EFEAD8'], 'P3 overprint': ['#00255F', '#EFEAD8'],
  'P4 body': ['#1F2622', '#E9EBDD'], 'P4 moss': ['#2F4A3A', '#E9EBDD'], 'P4 ink on lichen': ['#1F2622', '#C6F432'], 'P4 violet': ['#6A2F8F', '#E9EBDD'],
  'P5 body': ['#DDD1BE', '#19120F'], 'P5 kiln': ['#E2553A', '#19120F'], 'P5 spark': ['#6FD6FF', '#19120F'], 'P5 quiet': ['#8C7B6F', '#19120F'],
  'nous blue on white': ['#0000F2', '#FDFDFD'], 'nous ink': ['#1A1A1A', '#FDFDFD'] };
for (const [k, [a, b]] of Object.entries(pairs)) console.log(k.padEnd(22), a, b, cr(a, b));
