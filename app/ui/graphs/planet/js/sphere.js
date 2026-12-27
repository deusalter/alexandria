// sphere.js — the world laid on a sphere: massifs placed so related subjects are neighbours, every record a direction,
// the land as the CPU knows it (read back from the GPU splat, plus exact chains), summits, the years as strata, and routes
// that keep to high ground between massifs and cross at a real pass. Everything is in directions (unit vectors): no
// latitude/longitude grid anywhere, so there is no seam and no pole.
import { SCALES, MinHeap } from './layout.js';
import { FIRST_YEAR } from '../../years.js';

export const Y0 = FIRST_YEAR, NY = 16;
export const MARGIN = 0.06;   // each cube face is drawn a little past its edge, so filtering never runs off it

// the six faces of the cube: normal n and two axes s, t (the face's uv)
export const FACES = [
  [[1, 0, 0], [0, 1, 0], [0, 0, 1]], [[-1, 0, 0], [0, -1, 0], [0, 0, 1]],
  [[0, 1, 0], [-1, 0, 0], [0, 0, 1]], [[0, -1, 0], [1, 0, 0], [0, 0, 1]],
  [[0, 0, 1], [0, 1, 0], [-1, 0, 0]], [[0, 0, -1], [0, 1, 0], [1, 0, 0]],
];
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const norm = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
export const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
export const scl = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
// rotate v about the unit axis k by angle a (Rodrigues)
export function rot(v, k, a) {
  const c = Math.cos(a), s = Math.sin(a), kv = cross(k, v), kd = dot(k, v);
  return [v[0] * c + kv[0] * s + k[0] * kd * (1 - c), v[1] * c + kv[1] * s + k[1] * kd * (1 - c), v[2] * c + kv[2] * s + k[2] * kd * (1 - c)];
}
export const angle = (a, b) => Math.acos(Math.max(-1, Math.min(1, dot(a, b))));
/** The cosine of how far a massif of this width reaches: from there on its share of the ground, exp(-4 (angle / width)²), is less than a millionth. */
export const reachOf = (width) => (width * 1.86 < Math.PI ? Math.cos(width * 1.86) : -2);
// a tangent basis at d
export function basis(d) { const ref = Math.abs(d[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0]; const e1 = norm(cross(ref, d)); return [e1, cross(d, e1)]; }
// the unit tangent at a pointing toward b along the great circle
export function toward(a, b) { const t = add(b, a, -dot(a, b)); return norm(t); }
export function faceOf(d) {
  const ax = Math.abs(d[0]), ay = Math.abs(d[1]), az = Math.abs(d[2]);
  const f = ax >= ay && ax >= az ? (d[0] > 0 ? 0 : 1) : ay >= az ? (d[1] > 0 ? 2 : 3) : (d[2] > 0 ? 4 : 5);
  const [n, s, t] = FACES[f]; const dn = dot(d, n);
  return [f, dot(d, s) / dn, dot(d, t) / dn];
}
export const fromFace = (f, u, v) => { const [n, s, t] = FACES[f]; return norm([n[0] + s[0] * u + t[0] * v, n[1] + s[1] * u + t[1] * v, n[2] + s[2] * u + t[2] * v]); };

function mulberry32(a) { return function () { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

// ---------------------------------------------------------------- 1. the massifs on the sphere, and every record as a direction
export function placeOnSphere(W) {
  const t0 = performance.now();
  const { C, N, R, cx, cy, size, x, y, cl } = W;
  const Wm = W.W;   // relations between massifs (C x C)
  if (N === 0 || C === 0) {
    W.dirs = new Float32Array(0); W.M = []; W.rho = new Float32Array(0); W.k = 0.004; W.coverage = 0;
    W.sig = [0.12, 0.04, 0.01]; W.amp = SCALES.map((sc) => sc.amp);
    W.dir = () => [1, 0, 0];
    W.hashC = makeHash(W.dirs, 0, 0.05); W.hashL = makeHash(W.dirs, 0, 0.4);
    W.timings.sphere = +(performance.now() - t0).toFixed(1);
    return;
  }
  const small = C <= 14;
  // the land covers more of the world as the archive grows, and its grain gets finer (a richer world, not a muddier one)
  const coverage = small
    ? (C === 1 ? 0.036 : C === 2 ? 0.056 : Math.min(0.20, 0.02 + 0.008 * C))
    : Math.min(0.4, 0.22 * Math.pow(N / 5000, 0.16));
  const rich = Math.pow(5000 / Math.max(1, N), 0.2);
  let sumR2 = 0; for (let c = 0; c < C; c++) sumR2 += R[c] * R[c];
  const k = Math.sqrt(4 * coverage / Math.max(1e-6, sumR2));              // radians per plane unit
  const rho = Float32Array.from(R, (r) => r * k);
  // start from relief's own plane arrangement, wrapped round the globe (so neighbours begin as neighbours)
  let mnx = Infinity, mxx = -Infinity, mny = Infinity, mxy = -Infinity;
  for (let c = 0; c < C; c++) { mnx = Math.min(mnx, cx[c]); mxx = Math.max(mxx, cx[c]); mny = Math.min(mny, cy[c]); mxy = Math.max(mxy, cy[c]); }
  const lonSpan = small ? (C === 2 ? 0.76 : Math.min(2 * Math.PI * 0.85, 0.92 + (C - 1) * 0.115)) : 2 * Math.PI * 0.92;
  const latSpan = small ? (C === 2 ? 0.24 : Math.min(1.80, 0.72 + (C - 1) * 0.08)) : 2.0;
  const M = [];
  for (let c = 0; c < C; c++) {
    const nx = mxx - mnx > 1e-6 ? (cx[c] - mnx) / (mxx - mnx) - 0.5 : 0;
    const ny = mxy - mny > 1e-6 ? (cy[c] - mny) / (mxy - mny) - 0.5 : 0;
    const lon = nx * lonSpan, lat = -ny * latSpan;
    M.push([Math.cos(lat) * Math.cos(lon), Math.cos(lat) * Math.sin(lon), Math.sin(lat)]);
  }
  const sepK = small ? 1.16 : 1.18;
  const homeDir = [1, 0, 0];
  const ownPrimary = W.g.clusters.findIndex((c) => c.ownWork === 1);
  // Nearest book continents tied to (or largest beside) own work gather in the front hemisphere around it.
  const nearOwn = new Set();
  if (ownPrimary >= 0 && C > 2) {
    const others = [];
    for (let c = 0; c < C; c++) {
      if (c === ownPrimary || W.g.clusters[c]?.ownWork) continue;
      others.push({ c, tie: Wm[ownPrimary * C + c] || 0, sz: size[c] });
    }
    others.sort((a, b) => b.tie - a.tie || b.sz - a.sz);
    for (const o of others.slice(0, 3)) nearOwn.add(o.c);
  }
  if (ownPrimary >= 0) M[ownPrimary] = homeDir.slice();
  for (let it = 0; it < 420; it++) {
    const alpha = 1 - it / 420;
    for (let a = 0; a < C; a++) for (let b = a + 1; b < C; b++) {
      const th = angle(M[a], M[b]); const min = (rho[a] + rho[b]) * sepK + 0.045;
      let f = 0;
      if (th < min) f = -(min - th) * 0.5;
      else f = alpha * 0.0012 * Math.min(Wm[a * C + b], 60) * (th - min) * 30 / (30 + Math.min(size[a], size[b]));
      if (!f) continue;
      const denomS = (size[a] + size[b]) || 1;
      const ma = a === ownPrimary ? 0 : b === ownPrimary ? 1 : size[b] / denomS;
      const mb = a === ownPrimary ? 1 : b === ownPrimary ? 0 : 1 - ma;
      const ta = toward(M[a], M[b]), tb = toward(M[b], M[a]);
      M[a] = norm(add(M[a], ta, f * ma)); M[b] = norm(add(M[b], tb, f * mb));
    }
    if (ownPrimary >= 0) {
      M[ownPrimary] = homeDir.slice();
      for (const c of nearOwn) {
        const thH = angle(M[c], homeDir);
        const want = (rho[ownPrimary] + rho[c]) * sepK + 0.08;
        if (thH > want) M[c] = norm(add(M[c], toward(M[c], homeDir), (thH - want) * 0.09 * alpha));
      }
    }
    if (small && C > 1) {
      const maxArc = C <= 3 ? 0.62 : 0.96;
      for (let c = 0; c < C; c++) {
        if (c === ownPrimary) continue;
        const thH = angle(M[c], homeDir);
        const lim = Math.max(0.25, maxArc - rho[c] * 0.45);
        if (thH > lim) M[c] = norm(add(M[c], toward(M[c], homeDir), (thH - lim) * 0.18));
      }
    }
  }
  // each massif's plane is turned so its spurs, which reach toward related massifs in the plane, reach toward them here too
  const dirs = new Float32Array(N * 3);
  const frame = [];
  for (let c = 0; c < C; c++) {
    let [e1, e2] = basis(M[c]);
    let vpx = 0, vpy = 0, vsx = 0, vsy = 0;
    for (let b = 0; b < C; b++) { if (b === c) continue; const w = Wm[c * C + b]; if (!w) continue;
      const dx = cx[b] - cx[c], dy = cy[b] - cy[c], dl = Math.hypot(dx, dy) || 1; vpx += w * dx / dl; vpy += w * dy / dl;
      const tb = toward(M[c], M[b]); vsx += w * dot(tb, e1); vsy += w * dot(tb, e2); }
    const phi = Math.hypot(vpx, vpy) > 1e-6 && Math.hypot(vsx, vsy) > 1e-6 ? Math.atan2(vsy, vsx) - Math.atan2(vpy, vpx) : 0;
    const cs = Math.cos(phi), sn = Math.sin(phi);
    frame.push({ e1, e2, cs, sn });
  }
  const toSphere = (c, px, py) => { const { e1, e2, cs, sn } = frame[c]; const dx = (px - cx[c]) * k, dy = (py - cy[c]) * k; const a = dx * cs - dy * sn, b = dx * sn + dy * cs; return norm([M[c][0] + e1[0] * a + e2[0] * b, M[c][1] + e1[1] * a + e2[1] * b, M[c][2] + e1[2] * a + e2[2] * b]); };
  for (let i = 0; i < N; i++) { const p = toSphere(cl[i], x[i], y[i]); dirs[3 * i] = p[0]; dirs[3 * i + 1] = p[1]; dirs[3 * i + 2] = p[2]; }
  for (const h of W.heads) { h.dir = toSphere(h.cluster, h.x, h.y); }
  W.dirs = dirs; W.M = M; W.rho = rho; W.k = k; W.coverage = coverage;
  const sigLo = [0.036, 0.012, 0.0036], sigHi = [0.092, 0.029, 0.009];
  W.sig = SCALES.map((sc, idx) => {
    const raw = sc.sigma * W.u * k * rich;
    return Math.max(sigLo[idx], Math.min(sigHi[idx], raw));
  });   // league, furlong, chain, in radians
  W.amp = SCALES.map((sc) => sc.amp);
  W.dir = (i) => [dirs[3 * i], dirs[3 * i + 1], dirs[3 * i + 2]];
  // spatial hashes for exact sums (chain scale) and for league-wide neighbourhoods
  W.hashC = makeHash(dirs, N, W.sig[2] * 3);
  W.hashL = makeHash(dirs, N, W.sig[0] * 3);
  W.timings.sphere = +(performance.now() - t0).toFixed(1);
}

function makeHash(dirs, N, cell) {
  const K = Math.ceil(2 / cell) + 1, map = new Map();
  const key = (ix, iy, iz) => ix + K * (iy + K * iz);
  for (let i = 0; i < N; i++) {
    const ix = Math.floor((dirs[3 * i] + 1) / cell), iy = Math.floor((dirs[3 * i + 1] + 1) / cell), iz = Math.floor((dirs[3 * i + 2] + 1) / cell);
    const kk = key(ix, iy, iz); let a = map.get(kk); if (!a) map.set(kk, (a = [])); a.push(i);
  }
  return {
    query(d, r, fn) {
      const x0 = Math.floor((d[0] - r + 1) / cell), x1 = Math.floor((d[0] + r + 1) / cell);
      const y0 = Math.floor((d[1] - r + 1) / cell), y1 = Math.floor((d[1] + r + 1) / cell);
      const z0 = Math.floor((d[2] - r + 1) / cell), z1 = Math.floor((d[2] + r + 1) / cell);
      for (let iz = z0; iz <= z1; iz++) for (let iy = y0; iy <= y1; iy++) for (let ix = x0; ix <= x1; ix++) { const a = map.get(key(ix, iy, iz)); if (a) for (const i of a) fn(i); }
    },
  };
}

// ---------------------------------------------------------------- 2. the land as the CPU knows it
// fld: a read-back of the GPU splat, 6 faces x G x G, two channels: league+furlong, and the chain scale (averaged)
export function setField(W, data, G) { W.fld = { data, G }; }
function sampleFld(W, d, ch) {
  const { data, G } = W.fld; const [f, u, v] = faceOf(d);
  const tx = ((u / (1 + MARGIN)) + 1) / 2 * G - 0.5, ty = ((v / (1 + MARGIN)) + 1) / 2 * G - 0.5;
  const x0 = Math.max(0, Math.min(G - 2, Math.floor(tx))), y0 = Math.max(0, Math.min(G - 2, Math.floor(ty)));
  const fx = Math.min(1, Math.max(0, tx - x0)), fy = Math.min(1, Math.max(0, ty - y0));
  const base = f * G * G; const at = (xx, yy) => data[4 * (base + xx + G * yy) + ch];
  return (at(x0, y0) * (1 - fx) + at(x0 + 1, y0) * fx) * (1 - fy) + (at(x0, y0 + 1) * (1 - fx) + at(x0 + 1, y0 + 1) * fx) * fy;
}
// exact chain-scale height (the fine grain under a record), summed over its neighbours
export function chainH(W, d, yearMax = 1e9) {
  const s = W.sig[2], inv = -1 / (2 * s * s), cut = 9 * s * s, a = W.amp[2]; let H = 0;
  const D = W.dirs, nw = W.nw, yr = W.year;
  W.hashC.query(d, 3 * s, (i) => { if (yr[i] > yearMax) return; const dx = D[3 * i] - d[0], dy = D[3 * i + 1] - d[1], dz = D[3 * i + 2] - d[2], c2 = dx * dx + dy * dy + dz * dz; if (c2 < cut) H += a * nw[i] * Math.exp(c2 * inv); });
  return H;
}
export const Hfast = (W, d) => sampleFld(W, d, 0) + sampleFld(W, d, 1);           // read-back only (routes, camera)
export const Hexact = (W, d) => sampleFld(W, d, 0) + chainH(W, d);                  // league+furlong read back, chain exact
export const elev = (W, H) => Math.sqrt(Math.max(0, H) / W.Href);
export const eFast = (W, d) => elev(W, Hfast(W, d));
export const eExact = (W, d) => elev(W, Hexact(W, d));

// ---------------------------------------------------------------- 3. analysis: reference height, sea, summits, strata
export function analyse(W) {
  const t0 = performance.now();
  const { N } = W;
  if (N === 0 || W.C === 0) {
    W.Href = 1;
    W.er = new Float32Array(0);
    W.seaLevel = 0.12;
    W.massifs = [];
    W.Sy = new Float32Array(NY);
    W.timings.analyse = +(performance.now() - t0).toFixed(1);
    return;
  }
  // reference height: the 98.5th percentile of the ground under the records (as relief)
  const hs = new Float32Array(N);
  for (let i = 0; i < N; i++) hs[i] = Hexact(W, W.dir(i));
  const sorted = Float32Array.from(hs).sort();
  W.Href = Math.max(1e-6, sorted[Math.min(N - 1, Math.floor(N * 0.985))] || 1);
  W.er = Float32Array.from(hs, (h) => elev(W, h));
  const es = Float32Array.from(W.er).sort();
  W.seaLevel = Math.max(0.06, (es[Math.min(N - 1, Math.floor(N * 0.004))] || 0.1) * 0.62);
  // summits: climb from each summit's own record to the true crown
  const st0 = W.sig[2] * 0.8;
  for (const h of W.heads) {
    let p = W.dir(h.node), ev = eExact(W, p), step = st0 * 2;
    for (let it = 0; it < 40 && step > st0 * 0.08; it++) {
      const [e1, e2] = basis(p); let best = ev, bp = p;
      for (let a = 0; a < 8; a++) { const th = a * Math.PI / 4; const q = norm(add(add(p, e1, Math.cos(th) * step), e2, Math.sin(th) * step)); const v = eExact(W, q); if (v > best) { best = v; bp = q; } }
      if (best > ev) { ev = best; p = bp; } else step *= 0.5;
    }
    h.top = p; h.e = ev;
    h.peak = angle(p, W.dir(h.node)) < Math.max(W.sig[2] * 3, h.r * W.k * 0.55);
  }
  for (const a of W.heads) for (const b of W.heads) if (a !== b && a.peak && b.peak && angle(a.top, b.top) < W.sig[2] * 1.5 && b.count < a.count) b.peak = false;
  W.massifs = [];
  for (let c = 0; c < W.C; c++) {
    const name = W.g.clusters[c].name, book = W.headsOf[c].find((h) => W.g.nodes[h.node].label === name);
    let high = W.headsOf[c][0]; for (const h of W.headsOf[c]) if (h.e > high.e) high = h;
    // where the land has the name of a book, its summit is that book, though a chapter of it may stand a little higher
    if (book && !book.peak) { book.top = W.dir(book.node); book.e = eExact(W, book.top); book.peak = true; }
    W.massifs.push({
      c,
      top: book || high,
      book: !!book,
      several: W.headsOf[c].filter((h) => W.type[h.node] === 0).length > 1,
      high: high.e,
      name,
      count: W.size[c],
      dir: W.M[c],
      rho: W.rho[c],
      ownWork: W.g.clusters[c].ownWork || 0,
      unnamed: Boolean(W.g.clusters[c].unnamed),
    });
  }
  // Ensure even tiny real-archive works (e.g. 3-node Phaedrus) stand cleanly above the sea as visible islands.
  if (W.massifs.length) {
    let minTop = Infinity;
    for (const m of W.massifs) if (m.top.e < minTop) minTop = m.top.e;
    W.seaLevel = Math.min(0.38, W.seaLevel);
    if (isFinite(minTop) && minTop > 0) W.seaLevel = Math.max(0.05, Math.min(W.seaLevel, minTop * 0.52));
  }
  // the strata: hypsometric elevation strata so every continent shows crisp topographic relief
  const Sy = new Float32Array(W.C * NY);
  for (let c = 0; c < W.C; c++) {
    const topE = W.massifs[c].high;
    const eHi = Math.max(W.seaLevel + 0.14, topE * 0.65 + 0.35 * 1.02);
    for (let k = 0; k < NY; k++) {
      const frac = Math.pow((k + 1) / NY, 0.90);
      Sy[c * NY + k] = W.seaLevel + (eHi - W.seaLevel) * frac;
    }
  }
  W.Sy = Sy;
  W.timings.analyse = +(performance.now() - t0).toFixed(1);
}
// the year index (0..15) of the rock at d with elevation e (same blend as the shader)
export function yearAt(W, d, e) {
  let tw = 0; const T = new Float32Array(NY);
  for (let c = 0; c < W.C; c++) { const th = angle(d, W.M[c]) / (W.rho[c] * 1.15); let w = Math.exp(-2 * th * th); w *= w; tw += w; for (let k = 0; k < NY; k++) T[k] += w * W.Sy[c * NY + k]; }
  let k = 0; for (let y = 0; y < NY; y++) if (T[y] / (tw || 1) < e) k = y + 1; return Math.min(15, k);
}

// ---------------------------------------------------------------- 4. routes: least-cost paths over high ground on a cube grid, crossing at the lowest pass
export function buildRoutes(W) {
  const t0 = performance.now();
  const { C, E, src, dst, cl, ek, ep } = W;
  const pairs = new Map();
  for (let e = 0; e < E; e++) {
    let a = cl[src[e]], b = cl[dst[e]]; if (a === b) continue; if (a > b) { const t = a; a = b; b = t; }
    const key = a * C + b; let p = pairs.get(key);
    if (!p) { p = { a, b, count: 0, kinds: new Uint16Array(10), provs: new Uint16Array(5), edges: [] }; pairs.set(key, p); }
    p.count++; p.kinds[ek[e]]++; p.provs[ep[e]]++; p.edges.push(e);
  }
  const list = [...pairs.values()].sort((p, q) => q.count - p.count);
  const G = 96, NN = 6 * G * G;
  const ndir = new Float32Array(NN * 3), cost = new Float32Array(NN);
  const nodeOf = (d) => { const [f, u, v] = faceOf(d); const i = Math.max(0, Math.min(G - 1, Math.floor((u + 1) / 2 * G))), j = Math.max(0, Math.min(G - 1, Math.floor((v + 1) / 2 * G))); return f * G * G + i + G * j; };
  for (let f = 0; f < 6; f++) for (let j = 0; j < G; j++) for (let i = 0; i < G; i++) {
    const d = fromFace(f, (i + 0.5) / G * 2 - 1, (j + 0.5) / G * 2 - 1), q = f * G * G + i + G * j;
    ndir[3 * q] = d[0]; ndir[3 * q + 1] = d[1]; ndir[3 * q + 2] = d[2];
    const ev = eFast(W, d), low = Math.max(0, 1 - ev / 0.9);
    cost[q] = 1 + 9 * low * low + (ev < W.seaLevel ? 30 : 0);
  }
  // neighbours (across faces too: step in face space, then find the node of that direction)
  const nb = new Int32Array(NN * 8), nl = new Float32Array(NN * 8);
  for (let f = 0; f < 6; f++) for (let j = 0; j < G; j++) for (let i = 0; i < G; i++) {
    const q = f * G * G + i + G * j; const dq = [ndir[3 * q], ndir[3 * q + 1], ndir[3 * q + 2]]; let o = 0;
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      const ii = i + di, jj = j + dj; let r;
      if (ii >= 0 && jj >= 0 && ii < G && jj < G) r = f * G * G + ii + G * jj;
      else r = nodeOf(fromFace(f, (ii + 0.5) / G * 2 - 1, (jj + 0.5) / G * 2 - 1));
      nb[q * 8 + o] = r; nl[q * 8 + o] = angle(dq, [ndir[3 * r], ndir[3 * r + 1], ndir[3 * r + 2]]) / (2 / G); o++;
    }
  }
  const dist = new Float32Array(NN), prev = new Int32Array(NN);
  const bySource = new Map(); list.forEach((p) => { if (!bySource.has(p.a)) bySource.set(p.a, []); bySource.get(p.a).push(p); });
  for (const [a, plist] of bySource) {
    const s0 = nodeOf(W.massifs[a].top.top);
    dist.fill(Infinity); prev.fill(-1);
    const targets = new Map(); for (const p of plist) targets.set(nodeOf(W.massifs[p.b].top.top), p);
    let remaining = targets.size; const heap = new MinHeap(8192); dist[s0] = 0; heap.push(s0, 0);
    while (heap.size && remaining > 0) {
      const dk = heap.peekVal(); const k = heap.pop(); if (dk > dist[k]) continue;
      if (targets.has(k)) remaining--;
      for (let o = 0; o < 8; o++) { const r = nb[k * 8 + o]; if (r === k) continue; const nd = dist[k] + nl[k * 8 + o] * 0.5 * (cost[k] + cost[r]); if (nd < dist[r]) { dist[r] = nd; prev[r] = k; heap.push(r, nd); } }
    }
    for (const [tk, p] of targets) {
      const path = []; let k = tk, guard = 0;
      while (k >= 0 && guard++ < 1e5) { path.push(k); if (k === s0) break; k = prev[k]; }
      path.reverse();
      let pts = path.map((q) => [ndir[3 * q], ndir[3 * q + 1], ndir[3 * q + 2]]);
      pts[0] = W.massifs[a].top.top; pts[pts.length - 1] = W.massifs[p.b].top.top;
      for (let r = 0; r < 3; r++) pts = chaikin3(pts);
      let pass = null, low = Infinity;
      for (let q = 2; q < pts.length - 2; q++) { const ev = eFast(W, pts[q]); if (ev < low) { low = ev; pass = { d: pts[q], e: ev, k: q }; } }
      p.pts = pts; p.pass = pass;
    }
  }
  W.routes = list.filter((p) => p.pts);
  W.routesOfMassif = W.massifs.map(() => []); W.routes.forEach((r, k) => { W.routesOfMassif[r.a].push(k); W.routesOfMassif[r.b].push(k); });
  // the ground grid is kept: agents measure seas and far sides on it, and framing uses exact massif shorelines
  W.cgrid = { G, ndir, NN, nodeOf, nb };
  // shoreline hull for each massif: farthest land cell in 24 bearings around the massif's centre
  const NBINS = 24;
  const bases = W.massifs.map((m) => basis(m.dir));
  const bestA = W.massifs.map(() => new Float32Array(NBINS));
  const bestD = W.massifs.map(() => new Array(NBINS).fill(null));
  for (let q = 0; q < NN; q++) {
    const d = [ndir[3 * q], ndir[3 * q + 1], ndir[3 * q + 2]];
    if (eFast(W, d) < W.seaLevel) continue;
    let bc = -1, bd = Infinity;
    for (const m of W.massifs) { const a = angle(d, m.dir) - m.rho; if (a < bd) { bd = a; bc = m.c; } }
    if (bc < 0) continue;
    const m = W.massifs[bc]; const ang = angle(d, m.dir);
    if (ang > Math.max(m.rho * 2.1, 0.38)) continue;
    const [e1, e2] = bases[bc];
    const sec = Math.floor(((Math.atan2(dot(d, e2), dot(d, e1)) + Math.PI) / (2 * Math.PI)) * NBINS) % NBINS;
    if (ang > bestA[bc][sec]) { bestA[bc][sec] = ang; bestD[bc][sec] = d; }
  }
  for (let c = 0; c < C; c++) {
    const hull = bestD[c].filter(Boolean);
    if (hull.length < 4) { hull.push(W.massifs[c].top.top, W.massifs[c].dir); }
    W.massifs[c].hull = hull;
  }
  W.timings.routes = +(performance.now() - t0).toFixed(1);
}
function chaikin3(p) { if (p.length < 3) return p; const o = [p[0]]; for (let i = 0; i < p.length - 1; i++) { const a = p[i], b = p[i + 1]; o.push(norm([a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25, a[2] * 0.75 + b[2] * 0.25]), norm([a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75, a[2] * 0.25 + b[2] * 0.75])); } o.push(p[p.length - 1]); return o; }

// ---------------------------------------------------------------- 5. seas: open-water basins with true coast clearance and long axis (for agents to name)
export function findSeas(W) {
  const { G, ndir, NN, nb } = W.cgrid;
  const wet = new Uint8Array(NN);
  const steps = new Int16Array(NN).fill(-1);
  const queue = new Int32Array(NN);
  let qh = 0, qt = 0;
  for (let q = 0; q < NN; q++) {
    const d = [ndir[3 * q], ndir[3 * q + 1], ndir[3 * q + 2]];
    if (eFast(W, d) < W.seaLevel * 0.92) wet[q] = 1;
    else { steps[q] = 0; queue[qt++] = q; }
  }
  // multi-source BFS from land to measure distance into open water
  while (qh < qt) {
    const q = queue[qh++], s = steps[q] + 1;
    for (let o = 0; o < 4; o++) {
      const r = nb[q * 8 + o];
      if (steps[r] < 0) { steps[r] = s; queue[qt++] = r; }
    }
  }
  const radPerStep = (2 / G) * 0.85;
  const cand = [];
  for (let q = 0; q < NN; q += 2) {
    if (!wet[q] || steps[q] < 3) continue;
    const far = steps[q] * radPerStep;
    if (far < 0.045) continue;
    const d = [ndir[3 * q], ndir[3 * q + 1], ndir[3 * q + 2]];
    if (eFast(W, d) >= W.seaLevel * 0.72) continue;
    cand.push({ q, d, far });
  }
  cand.sort((a, b) => b.far - a.far);
  const out = [];
  for (const s of cand) {
    if (out.every((o) => angle(o.d, s.d) > 0.34)) out.push(s);
    if (out.length >= 40) break;
  }
  // fit each basin's long axis (PCA over its open-water cells) and verify open-water span along it
  const march = (d0, dir, maxA) => {
    let a = 0;
    for (let t = 0.012; t <= maxA; t += 0.012) {
      const p = norm(add(scl(d0, Math.cos(t)), dir, Math.sin(t)));
      if (eFast(W, p) >= W.seaLevel * 0.88) break;
      a = t;
    }
    return a;
  };
  for (let si = 0; si < out.length; si++) {
    const s = out[si];
    const [e1, e2] = basis(s.d);
    let sw = 0, mu = 0, mv = 0, suu = 0, suv = 0, svv = 0;
    const maxR = Math.min(0.45, Math.max(0.20, s.far * 2.4));
    const cosR = Math.cos(maxR);
    for (let q = 0; q < NN; q += 2) {
      if (!wet[q] || steps[q] < 2) continue;
      const dx = ndir[3 * q], dy = ndir[3 * q + 1], dz = ndir[3 * q + 2];
      const dp = dx * s.d[0] + dy * s.d[1] + dz * s.d[2];
      if (dp < cosR) continue;
      let nearer = false;
      for (let oi = 0; oi < out.length; oi++) {
        if (oi === si) continue;
        const od = out[oi].d;
        if (dx * od[0] + dy * od[1] + dz * od[2] > dp) { nearer = true; break; }
      }
      if (nearer) continue;
      const w = steps[q];
      const u = dx * e1[0] + dy * e1[1] + dz * e1[2];
      const v = dx * e2[0] + dy * e2[1] + dz * e2[2];
      sw += w; mu += w * u; mv += w * v;
      suu += w * u * u; suv += w * u * v; svv += w * v * v;
    }
    let axis = e1, elong = 1;
    if (sw > 0) {
      mu /= sw; mv /= sw;
      const cxx = suu / sw - mu * mu, cxy = suv / sw - mu * mv, cyy = svv / sw - mv * mv;
      const phi = 0.5 * Math.atan2(2 * cxy, cxx - cyy);
      axis = norm(add(scl(e1, Math.cos(phi)), e2, Math.sin(phi)));
      const tr = cxx + cyy, det = cxx * cyy - cxy * cxy;
      const disc = Math.sqrt(Math.max(0, tr * tr * 0.25 - det));
      const l1 = Math.max(1e-6, tr * 0.5 + disc), l2 = Math.max(1e-6, tr * 0.5 - disc);
      elong = Math.sqrt(l1 / l2);
    }
    let pos = march(s.d, axis, 0.45), neg = march(s.d, scl(axis, -1), 0.45);
    // gently centre along the channel if that keeps us in deep water
    const shift = (pos - neg) * 0.3;
    if (Math.abs(shift) > 0.015) {
      const p2 = norm(add(scl(s.d, Math.cos(shift)), axis, Math.sin(shift)));
      if (eFast(W, p2) < W.seaLevel * 0.65) {
        s.d = p2;
        axis = norm(add(axis, s.d, -dot(axis, s.d)));
        pos = march(s.d, axis, 0.45); neg = march(s.d, scl(axis, -1), 0.45);
      }
    }
    s.axis = axis;
    s.span = pos + neg;
    s.elong = elong;
    // two nearest land massifs bordering this basin
    if (!W.massifs.length) { s.between = [-1, -1]; continue; }
    let n1 = 0, n2 = 0, d0 = Infinity, d1 = Infinity;
    for (const m of W.massifs) {
      const a = angle(s.d, m.dir) - m.rho;
      if (a < d0) { d1 = d0; n2 = n1; d0 = a; n1 = m.c; }
      else if (a < d1) { d1 = a; n2 = m.c; }
    }
    s.between = [n1, n2];
  }
  W.seas = out;
}
