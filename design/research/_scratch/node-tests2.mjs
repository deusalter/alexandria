// node design/research/_scratch/node-tests2.mjs — non-force layouts, camera maths, space colonization.
import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
(0, eval)(fs.readFileSync(path.join(here, 'common.js'), 'utf8'));
const AX = globalThis.AX;
const g = AX.makeTestGraph(10000, 40000);
const { N, E, C, comm, year, src, dst, degree } = g;
const GA = Math.PI * (3 - Math.sqrt(5));
const check = (name, x, y, z) => { let bad = 0, r = 0; for (let i = 0; i < x.length; i++) { if (!isFinite(x[i]) || !isFinite(y[i]) || (z && !isFinite(z[i]))) bad++; r = Math.max(r, Math.hypot(x[i], y[i], z ? z[i] : 0)); } console.log(name.padEnd(28), 'NaN', bad, 'maxR', r.toFixed(2)); };
const time = (name, fn) => { const t = performance.now(); const r = fn(); console.log(name.padEnd(28), (performance.now() - t).toFixed(1), 'ms'); return r; };

// --- phyllotaxis (sunflower): rank k → position; rank by importance so hubs sit at the centre
function phyllotaxis(order, spacing = 6) { const x = new Float32Array(order.length), y = new Float32Array(order.length);
  order.forEach((i, k) => { const r = spacing * Math.sqrt(k + 0.5), t = k * GA; x[i] = r * Math.cos(t); y[i] = r * Math.sin(t); }); return { x, y }; }

// --- concentric time: radius = year, angle = community sector (+ within-sector order)
function radialByTime(y0 = 1850, y1 = 2026, r0 = 120, r1 = 700) { const x = new Float32Array(N), y = new Float32Array(N);
  const sizes = new Uint32Array(C), seen = new Uint32Array(C); for (let i = 0; i < N; i++) sizes[comm[i]]++;
  const start = new Float32Array(C + 1); for (let c = 0; c < C; c++) start[c + 1] = start[c] + sizes[c] / N * Math.PI * 2;   // sector width ∝ community size
  for (let i = 0; i < N; i++) { const c = comm[i], f = (seen[c]++ + 0.5) / sizes[c];
    const a = start[c] + f * (start[c + 1] - start[c]) * 0.92, r = r0 + (year[i] - y0) / (y1 - y0) * (r1 - r0);
    x[i] = r * Math.cos(a); y[i] = r * Math.sin(a); } return { x, y }; }

// --- spiral galaxy: communities ride logarithmic arms; pitch ≈ 14°
function spiralGalaxy(arms = 4, R = 700, rnd = AX.mulberry32(2)) { const x = new Float32Array(N), y = new Float32Array(N);
  const gauss = () => (rnd() + rnd() + rnd() + rnd() - 2) * 0.87;
  for (let i = 0; i < N; i++) { const arm = comm[i] % arms, t = Math.pow(rnd(), 0.7);              // t: 0 core … 1 rim
    const r = R * t, theta = arm / arms * Math.PI * 2 + Math.log(1 + r / 40) / Math.tan(14 * Math.PI / 180) * 0.25 + gauss() * 0.22 * (1 - 0.6 * t);
    x[i] = r * Math.cos(theta) + gauss() * 8; y[i] = r * Math.sin(theta) + gauss() * 8; } return { x, y }; }

// --- strata: one horizontal band per decade, x by community then by degree, gentle sedimentary wobble
function strata(width = 1600, bandH = 34) { const x = new Float32Array(N), y = new Float32Array(N); const bands = new Map();
  for (let i = 0; i < N; i++) { const b = Math.floor(year[i] / 10); if (!bands.has(b)) bands.set(b, []); bands.get(b).push(i); }
  const keys = [...bands.keys()].sort((a, b) => a - b);
  keys.forEach((b, row) => { const m = bands.get(b).sort((p, q) => comm[p] - comm[q] || degree[q] - degree[p]);
    m.forEach((i, k) => { const u = (k + 0.5) / m.length; x[i] = (u - 0.5) * width;
      y[i] = (row - keys.length / 2) * bandH + Math.sin(u * 9 + row * 0.7) * 7 + ((i * 2654435761 >>> 0) / 4294967296 - 0.5) * bandH * 0.6; }); });
  return { x, y }; }

// --- Hilbert curve: index d → cell (x, y) on a 2^order grid; neighbours on the curve stay neighbours in the plane
function hilbertD2XY(order, d) { let x = 0, y = 0, t = d; for (let s = 1; s < (1 << order); s <<= 1) { const rx = 1 & (t >> 1), ry = 1 & (t ^ rx);
    if (ry === 0) { if (rx === 1) { x = s - 1 - x; y = s - 1 - y; } const q = x; x = y; y = q; } x += s * rx; y += s * ry; t >>= 2; } return [x, y]; }
function hilbertLayout(order1d, cell = 9) { const o = Math.ceil(Math.log2(Math.sqrt(order1d.length))), side = 1 << o, x = new Float32Array(order1d.length), y = new Float32Array(order1d.length);
  const stride = (side * side) / order1d.length;
  order1d.forEach((i, k) => { const [hx, hy] = hilbertD2XY(o, Math.floor(k * stride)); x[i] = (hx - side / 2) * cell; y[i] = (hy - side / 2) * cell; }); return { x, y }; }

// --- spanning tree (BFS from the highest-degree node) → radial dendrogram + Poincaré disk
function spanningTree() { const off = new Uint32Array(N + 1); for (let e = 0; e < E; e++) { off[src[e] + 1]++; off[dst[e] + 1]++; } for (let i = 0; i < N; i++) off[i + 1] += off[i];
  const adj = new Uint32Array(2 * E), fill = off.slice(0, N); for (let e = 0; e < E; e++) { adj[fill[src[e]]++] = dst[e]; adj[fill[dst[e]]++] = src[e]; }
  const parent = new Int32Array(N).fill(-2), depth = new Uint16Array(N), orderBFS = [];
  const roots = Array.from({ length: N }, (_, i) => i).sort((a, b) => degree[b] - degree[a]);
  for (const r of roots) { if (parent[r] !== -2) continue; parent[r] = -1; const q = [r];           // forest: one tree per component
    for (let h = 0; h < q.length; h++) { const u = q[h]; orderBFS.push(u); for (let k = off[u]; k < off[u + 1]; k++) { const v = adj[k]; if (parent[v] === -2) { parent[v] = u; depth[v] = depth[u] + 1; q.push(v); } } } }
  return { parent, depth, orderBFS }; }
function radialDendrogram(tree, ring = 70) { const { parent, depth, orderBFS } = tree; const leaves = new Float64Array(N), a0 = new Float64Array(N), used = new Float64Array(N);
  for (let k = N - 1; k >= 0; k--) { const u = orderBFS[k]; if (leaves[u] === 0) leaves[u] = 1; if (parent[u] >= 0) leaves[parent[u]] += leaves[u]; }
  let total = 0; for (const u of orderBFS) if (parent[u] < 0) { a0[u] = total; total += leaves[u]; }
  const x = new Float32Array(N), y = new Float32Array(N);
  for (const u of orderBFS) { const p = parent[u]; if (p >= 0) { a0[u] = a0[p] + used[p]; used[p] += leaves[u]; }     // children take consecutive wedges of the parent's wedge
    const a = (a0[u] + leaves[u] / 2) / total * Math.PI * 2, r = depth[u] * ring; x[u] = r * Math.cos(a); y[u] = r * Math.sin(a); }
  return { x, y, angle: a0, leaves, total }; }
// Poincaré disk: same wedges, hyperbolic radius grows linearly with depth → euclidean r = tanh(ρ/2). Infinite room at the rim.
function poincare(tree, dend, step = 0.55) { const x = new Float32Array(N), y = new Float32Array(N);
  for (let u = 0; u < N; u++) { const a = (dend.angle[u] + dend.leaves[u] / 2) / dend.total * Math.PI * 2, r = Math.tanh(tree.depth[u] * step / 2); x[u] = r * Math.cos(a); y[u] = r * Math.sin(a); } return { x, y }; }
// Möbius translation that brings disk point (ax, ay) to the centre: z' = (z − a) / (1 − conj(a)·z). Do this in the vertex shader for focus+context.
function mobius(zx, zy, ax, ay) { const nx = zx - ax, ny = zy - ay, dx = 1 - (ax * zx + ay * zy), dy = -(ax * zy - ay * zx), d = dx * dx + dy * dy; return [(nx * dx + ny * dy) / d, (ny * dx - nx * dy) / d]; }

// --- celestial sphere: each community is a "constellation patch" on a Fibonacci sphere
function celestialSphere(R = 600, rnd = AX.mulberry32(8)) { const x = new Float32Array(N), y = new Float32Array(N), z = new Float32Array(N);
  const cdir = Array.from({ length: C }, (_, c) => { const zz = 1 - 2 * (c + 0.5) / C, r = Math.sqrt(1 - zz * zz), t = c * GA; return [r * Math.cos(t), zz, r * Math.sin(t)]; });
  const sizes = new Uint32Array(C); for (let i = 0; i < N; i++) sizes[comm[i]]++;
  for (let i = 0; i < N; i++) { const d = cdir[comm[i]], spread = 0.9 * Math.sqrt(sizes[comm[i]] / N);       // angular radius ∝ sqrt(share of the sky)
    let vx = d[0] + (rnd() + rnd() + rnd() - 1.5) * spread, vy = d[1] + (rnd() + rnd() + rnd() - 1.5) * spread, vz = d[2] + (rnd() + rnd() + rnd() - 1.5) * spread;
    const l = Math.hypot(vx, vy, vz); x[i] = vx / l * R; y[i] = vy / l * R; z[i] = vz / l * R; } return { x, y, z }; }
// stereographic chart of the sphere (star-atlas plate), projecting from the −Y pole
const stereographic = (x, y, z, R) => [2 * R * x / (R + y), 2 * R * z / (R + y)];

const byDeg = Array.from({ length: N }, (_, i) => i).sort((a, b) => degree[b] - degree[a]);
let L;
L = time('phyllotaxis', () => phyllotaxis(byDeg)); check('  phyllotaxis', L.x, L.y);
L = time('radialByTime', () => radialByTime()); check('  radialByTime', L.x, L.y);
L = time('spiralGalaxy', () => spiralGalaxy()); check('  spiralGalaxy', L.x, L.y);
L = time('strata', () => strata()); check('  strata', L.x, L.y);
const hOrder = Array.from({ length: N }, (_, i) => i).sort((a, b) => comm[a] - comm[b] || year[a] - year[b]);
L = time('hilbert', () => hilbertLayout(hOrder)); check('  hilbert', L.x, L.y);
{ const seen = new Set(); let dup = 0; for (let i = 0; i < N; i++) { const k = L.x[i] + ',' + L.y[i]; if (seen.has(k)) dup++; seen.add(k); } console.log('  hilbert duplicate cells', dup, 'adjacent steps unit?', (() => { let ok = 0; for (let d = 0; d < 1023; d++) { const a = hilbertD2XY(5, d), b = hilbertD2XY(5, d + 1); if (Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) === 1) ok++; } return ok === 1023; })()); }
const tree = time('spanningTree', () => spanningTree());
const dend = time('radialDendrogram', () => radialDendrogram(tree)); check('  radialDendrogram', dend.x, dend.y);
console.log('  max depth', Math.max(...tree.depth), 'reached', tree.orderBFS.length);
L = time('poincare', () => poincare(tree, dend)); check('  poincare', L.x, L.y);
{ const [mx, my] = mobius(L.x[77], L.y[77], L.x[77], L.y[77]); const [bx, by] = mobius(0.99, 0, 0.5, 0.3); console.log('  mobius(a→0)', mx.toFixed(6), my.toFixed(6), '| stays in disk', Math.hypot(bx, by) < 1); }
L = time('celestialSphere', () => celestialSphere()); check('  celestialSphere', L.x, L.y, L.z);
console.log('  stereographic sample', stereographic(L.x[0], L.y[0], L.z[0], 600).map((v) => v.toFixed(1)));

// --- camera: zoom about cursor keeps the world point under the cursor fixed ------------------------
{ const cam = { x: 120, y: -40, zoom: 1.5 }, W = 1600, H = 1000;
  const toWorld = (sx, sy) => [cam.x + (sx - W / 2) / cam.zoom, cam.y - (sy - H / 2) / cam.zoom];
  function zoomAbout(sx, sy, factor) { const [wx, wy] = toWorld(sx, sy); cam.zoom *= factor; cam.x = wx - (sx - W / 2) / cam.zoom; cam.y = wy + (sy - H / 2) / cam.zoom; }
  const before = toWorld(300, 700); zoomAbout(300, 700, 3.7); const after = toWorld(300, 700);
  console.log('zoomAbout invariant error', Math.hypot(before[0] - after[0], before[1] - after[1]).toExponential(2)); }

// --- space colonization (Runions et al. 2007): grow a branching skeleton from a root toward attractor points
function spaceColonize(root, attractors, { influence = 60, kill = 8, seg = 5, maxNodes = 4000 } = {}) {
  const nx = [root[0]], ny = [root[1]], parent = [-1]; const alive = new Uint8Array(attractors.length / 2).fill(1); let live = alive.length;
  const inf2 = influence * influence, kill2 = kill * kill;
  while (live > 0 && nx.length < maxNodes) {
    const ax = new Float32Array(nx.length), ay = new Float32Array(nx.length), cnt = new Uint16Array(nx.length);
    for (let a = 0; a < alive.length; a++) { if (!alive[a]) continue; const px = attractors[a * 2], py = attractors[a * 2 + 1]; let best = -1, bd = inf2;
      for (let k = 0; k < nx.length; k++) { const d = (nx[k] - px) ** 2 + (ny[k] - py) ** 2; if (d < bd) { bd = d; best = k; } }
      if (best < 0) continue; if (bd < kill2) { alive[a] = 0; live--; continue; }
      const d = Math.sqrt(bd); ax[best] += (px - nx[best]) / d; ay[best] += (py - ny[best]) / d; cnt[best]++; }
    let grew = 0; const n0 = nx.length;
    for (let k = 0; k < n0; k++) { if (!cnt[k]) continue; const l = Math.hypot(ax[k], ay[k]); if (l < 1e-6) continue;
      nx.push(nx[k] + ax[k] / l * seg); ny.push(ny[k] + ay[k] / l * seg); parent.push(k); grew++; }
    if (!grew) break;                                           // remaining attractors are out of reach
  }
  return { x: nx, y: ny, parent };
}
{ // attractors = points sampled along one node's REAL edges (so the arbor only reaches toward true neighbours)
  const rnd = AX.mulberry32(6), Lc = AX.communityLayout(g); const hub = byDeg[0]; const pts = [];
  for (let e = 0; e < E; e++) { if (src[e] !== hub && dst[e] !== hub) continue; const o = src[e] === hub ? dst[e] : src[e];
    for (let s = 1; s <= 6; s++) { const t = s / 6; pts.push(Lc.x[hub] + (Lc.x[o] - Lc.x[hub]) * t + (rnd() - 0.5) * 10, Lc.y[hub] + (Lc.y[o] - Lc.y[hub]) * t + (rnd() - 0.5) * 10); } }
  const t = performance.now(); const arbor = spaceColonize([Lc.x[hub], Lc.y[hub]], new Float32Array(pts), { influence: 80, kill: 6, seg: 4 });
  console.log(`spaceColonize: hub degree ${degree[hub]}, ${pts.length / 2} attractors → ${arbor.x.length} skeleton nodes in ${(performance.now() - t).toFixed(1)} ms`); }
