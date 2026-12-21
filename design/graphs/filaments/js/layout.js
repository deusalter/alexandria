// Filaments — the cosmic-web layout (round two).
//
// The web is built from the data, not decorated onto it:
//   knots      = superclusters (one per motif), sized by membership;
//   filaments  = the relational backbone between knots — the maximum spanning tree of relation
//                strength plus each knot's two strongest ties; every relation between two subjects
//                travels along it;
//   walls      = nodes that relate to two or more other subjects, placed by the share of their
//                relations (barycentric), so they hang in the sheet between those knots;
//   voids      = the empty cells the backbone encloses. They are found afterwards (largest empty
//                spheres) and named by the subjects that bound them and never meet across them.
// Knot positions come from stress majorisation on backbone path lengths (subjects that never talk
// are pushed a long way apart), so position means "how far apart her reading keeps these subjects".
// Inside a knot, a node's direction is its branch of the hub tree and its radius is its year:
// a knot accretes outward from 2011 at the core to 2026 at the rim.

export function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function layoutWeb(T, o = {}) {
  const t0 = performance.now();
  const N = T.nodeCount, C = T.clusterCount, E = T.edgeCount;
  const comm = T.nodeCluster, off = o.adjOffsets, adj = o.adjNeighbors, year = T.nodeYear;
  const parent = o.parent, hub = o.clusterHub;
  const rnd = mulberry32(((o.seed | 0) * 7919 + 17) | 0);
  const gauss = () => { let u = 0; while (!u) u = rnd(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(6.283185307 * rnd()); };

  // ---- 1. relation strength between subjects
  const size = new Float64Array(C);
  for (let i = 0; i < N; i++) size[comm[i]]++;
  const W = new Float64Array(C * C);
  for (let e = 0; e < E; e++) {
    const a = comm[T.edges[2 * e]], b = comm[T.edges[2 * e + 1]];
    if (a !== b) { W[a * C + b]++; W[b * C + a]++; }
  }
  const score = (a, b) => W[a * C + b] / Math.sqrt(size[a] * size[b]);

  // ---- 2. backbone: maximum spanning tree of strength + each knot's two strongest ties
  const pairs = [];
  for (let a = 0; a < C; a++) for (let b = a + 1; b < C; b++) if (W[a * C + b] > 0) pairs.push([a, b, score(a, b)]);
  pairs.sort((p, q) => q[2] - p[2]);
  const bb = new Uint8Array(C * C);
  const uf = Array.from({ length: C }, (_, i) => i);
  const find = (x) => { while (uf[x] !== x) { uf[x] = uf[uf[x]]; x = uf[x]; } return x; };
  for (const [a, b] of pairs) { const ra = find(a), rb = find(b); if (ra !== rb) { uf[ra] = rb; bb[a * C + b] = bb[b * C + a] = 1; } }
  for (let c = 0; c < C; c++) {
    const mine = pairs.filter((p) => (p[0] === c || p[1] === c) && W[p[0] * C + p[1]] >= 3).slice(0, 2);
    for (const [a, b] of mine) bb[a * C + b] = bb[b * C + a] = 1;
  }
  const maxScore = pairs.length ? pairs[0][2] : 1;

  // ---- 3. knot radii and backbone path lengths
  const sc = Math.cbrt(N / 5000);
  const crad = new Float32Array(C);
  for (let c = 0; c < C; c++) crad[c] = 10.5 * Math.cbrt(size[c]);
  const sorted = Array.from(crad).sort((p, q) => p - q);
  const Lf = 2.4 * sorted[C >> 1] + 120 * sc;
  const D = new Float64Array(C * C).fill(Infinity);
  for (let a = 0; a < C; a++) D[a * C + a] = 0;
  for (let a = 0; a < C; a++) for (let b = 0; b < C; b++) if (bb[a * C + b]) {
    D[a * C + b] = crad[a] + crad[b] + Lf * (1.25 - 0.55 * Math.sqrt(Math.min(1, score(a, b) / maxScore)));
  }
  for (let k = 0; k < C; k++) for (let i = 0; i < C; i++) for (let j = 0; j < C; j++) {
    const v = D[i * C + k] + D[k * C + j]; if (v < D[i * C + j]) D[i * C + j] = v;
  }
  let dmax = 0; for (let i = 0; i < C * C; i++) if (Number.isFinite(D[i])) dmax = Math.max(dmax, D[i]);
  for (let a = 0; a < C; a++) for (let b = 0; b < C; b++) {
    if (a === b) continue;
    if (!Number.isFinite(D[a * C + b])) D[a * C + b] = dmax * 1.1;
    // subjects she has never connected are held a long way apart: this is what opens the voids
    if (W[a * C + b] === 0) D[a * C + b] = Math.max(D[a * C + b], crad[a] + crad[b] + 2.6 * Lf);
  }

  // ---- 4. knot positions: stress majorisation (Gauss–Seidel SMACOF) in 3D
  const K = new Float64Array(C * 3);
  for (let c = 0; c < C; c++) {
    let x, y, z; do { x = rnd() * 2 - 1; y = rnd() * 2 - 1; z = rnd() * 2 - 1; } while (x * x + y * y + z * z > 1);
    K[c * 3] = x * dmax * 0.5; K[c * 3 + 1] = y * dmax * 0.5; K[c * 3 + 2] = z * dmax * 0.5;
  }
  for (let sweep = 0; sweep < 500; sweep++) {
    for (let i = 0; i < C; i++) {
      let sx = 0, sy = 0, sz = 0, sw = 0;
      for (let j = 0; j < C; j++) {
        if (j === i) continue;
        const dij = D[i * C + j], w = 1 / (dij * dij);
        const dx = K[i * 3] - K[j * 3], dy = K[i * 3 + 1] - K[j * 3 + 1], dz = K[i * 3 + 2] - K[j * 3 + 2];
        const d = Math.hypot(dx, dy, dz) || 1e-6;
        sx += w * (K[j * 3] + dij * dx / d); sy += w * (K[j * 3 + 1] + dij * dy / d); sz += w * (K[j * 3 + 2] + dij * dz / d); sw += w;
      }
      K[i * 3] = sx / sw; K[i * 3 + 1] = sy / sw; K[i * 3 + 2] = sz / sw;
    }
  }
  // no two knots closer than their radii and a short filament
  for (let it = 0; it < 60; it++) {
    for (let i = 0; i < C; i++) for (let j = i + 1; j < C; j++) {
      const dx = K[i * 3] - K[j * 3], dy = K[i * 3 + 1] - K[j * 3 + 1], dz = K[i * 3 + 2] - K[j * 3 + 2];
      const d = Math.hypot(dx, dy, dz) || 1e-6, m = crad[i] + crad[j] + 0.75 * Lf;
      if (d < m) { const f = (m - d) / d * 0.5; K[i * 3] += dx * f; K[i * 3 + 1] += dy * f; K[i * 3 + 2] += dz * f; K[j * 3] -= dx * f; K[j * 3 + 1] -= dy * f; K[j * 3 + 2] -= dz * f; }
    }
  }

  // ---- 4b. filaments: backbone edges, each with its own gentle bend; every pair's route along them
  const bbList = [];
  for (let a = 0; a < C; a++) for (let b = a + 1; b < C; b++) if (bb[a * C + b]) bbList.push([a, b]);
  const G2 = new Float64Array(C * C).fill(Infinity), nxt = new Int32Array(C * C).fill(-1);
  for (let a = 0; a < C; a++) { G2[a * C + a] = 0; nxt[a * C + a] = a; }
  for (const [a, b] of bbList) {
    const d = Math.hypot(K[a * 3] - K[b * 3], K[a * 3 + 1] - K[b * 3 + 1], K[a * 3 + 2] - K[b * 3 + 2]);
    G2[a * C + b] = G2[b * C + a] = d; nxt[a * C + b] = b; nxt[b * C + a] = a;
  }
  for (let k = 0; k < C; k++) for (let i = 0; i < C; i++) for (let j = 0; j < C; j++) {
    const v = G2[i * C + k] + G2[k * C + j]; if (v < G2[i * C + j]) { G2[i * C + j] = v; nxt[i * C + j] = nxt[i * C + k]; }
  }
  // each filament bends a little (as real ones do); every ribbon that travels it shares the bend
  const bendIx = new Int32Array(C * C).fill(-1), bends = [];
  bbList.forEach(([a, b], k) => {
    const A = K.subarray(a * 3, a * 3 + 3), B = K.subarray(b * 3, b * 3 + 3);
    const v = [B[0] - A[0], B[1] - A[1], B[2] - A[2]], len = Math.hypot(...v);
    let r = [gauss(), gauss(), gauss()];
    const dv = (r[0] * v[0] + r[1] * v[1] + r[2] * v[2]) / (len * len);
    r = r.map((x, q) => x - v[q] * dv); const rl = Math.hypot(...r) || 1;
    const amt = len * (0.07 + 0.09 * rnd());
    const t = 0.4 + 0.2 * rnd();
    bends.push(A[0] + v[0] * t + r[0] / rl * amt, A[1] + v[1] * t + r[1] / rl * amt, A[2] + v[2] * t + r[2] / rl * amt);
    bendIx[a * C + b] = bendIx[b * C + a] = k;
  });
  const STRIDE = 12, routes = [];
  for (const [a, b] of pairs) {
    const p = [a]; let u = a;
    while (u !== b && p.length < 24) { u = nxt[u * C + b]; if (u < 0) break; p.push(u); }
    if (p[p.length - 1] !== b) { p.length = 0; p.push(a, b); }
    let mid = p.slice(1, -1);
    if (mid.length > 3) mid = [0, 1, 2].map((q) => mid[Math.round(q * (mid.length - 1) / 2)]);
    const seq = [a, ...mid, b], pts = [];
    for (let k = 0; k + 1 < seq.length; k++) {
      const bi = bendIx[seq[k] * C + seq[k + 1]];
      if (bi >= 0) pts.push(C + bi);
      if (k + 1 < seq.length - 1) pts.push(seq[k + 1]);
    }
    const row = [a, b, W[a * C + b], pts.length, ...pts.slice(0, 8)]; row[3] = Math.min(8, pts.length);
    while (row.length < STRIDE) row.push(0);
    routes.push(...row);
  }

  // the polyline a pair's relations travel (knots and bends), for placing the objects that bridge them
  const ptOf = (v) => (v < C ? [K[v * 3], K[v * 3 + 1], K[v * 3 + 2]] : [bends[(v - C) * 3], bends[(v - C) * 3 + 1], bends[(v - C) * 3 + 2]]);
  const routeOf = new Map();
  for (let k = 0; k < routes.length / STRIDE; k++) {
    const a = routes[k * STRIDE], b = routes[k * STRIDE + 1], n = routes[k * STRIDE + 3];
    const pts = [ptOf(a)]; for (let j = 0; j < n; j++) pts.push(ptOf(routes[k * STRIDE + 4 + j])); pts.push(ptOf(b));
    const cum = [0]; for (let j = 1; j < pts.length; j++) cum.push(cum[j - 1] + Math.hypot(pts[j][0] - pts[j - 1][0], pts[j][1] - pts[j - 1][1], pts[j][2] - pts[j - 1][2]));
    routeOf.set(a * C + b, { pts, cum }); routeOf.set(b * C + a, { pts: pts.slice().reverse(), cum: cum.map((x) => cum[cum.length - 1] - x).reverse() });
  }
  const along = (a, c, f) => {               // point at fraction f of the way from knot a toward c, along the route
    const r = routeOf.get(a * C + c); if (!r) return null;
    const L = r.cum[r.cum.length - 1] * f;
    let j = 1; while (j < r.cum.length - 1 && r.cum[j] < L) j++;
    const t = (L - r.cum[j - 1]) / Math.max(1e-6, r.cum[j] - r.cum[j - 1]);
    const P = r.pts[j - 1], Q2 = r.pts[j];
    return [P[0] + (Q2[0] - P[0]) * t - K[a * 3], P[1] + (Q2[1] - P[1]) * t - K[a * 3 + 1], P[2] + (Q2[2] - P[2]) * t - K[a * 3 + 2]];
  };

  // ---- 5. nodes. Hub tree branches give directions; years give radii; other subjects pull outward
  const branch = new Int32Array(N).fill(-1), depth = new Uint8Array(N);
  const isTop = (i) => i === hub[comm[i]];
  for (let i = 0; i < N; i++) {
    if (branch[i] >= 0) continue;
    if (isTop(i)) { branch[i] = i; continue; }
    const chain = []; let u = i, root = -1, base = 0;
    for (;;) {
      if (branch[u] >= 0 && !isTop(u)) { root = branch[u]; base = depth[u] + 1; break; }
      chain.push(u);
      const p = parent[u];
      if (p >= N || isTop(p) || chain.length > 64) { root = u; base = 0; break; }
      u = p;
    }
    // chain runs from i up to (but excluding) the known part; its last element is nearest the root
    const known = branch[u] >= 0 && !isTop(u) && chain[chain.length - 1] !== u;
    for (let k = chain.length - 1, dd = 0; k >= 0; k--, dd++) { branch[chain[k]] = root; depth[chain[k]] = Math.min(255, (known ? base : 0) + dd); }
  }
  // branch directions: Fibonacci sphere per knot, biggest branches first
  const bsize = new Uint32Array(N);
  for (let i = 0; i < N; i++) bsize[branch[i]]++;
  const roots = Array.from({ length: C }, () => []);
  for (let i = 0; i < N; i++) if (branch[i] === i && !isTop(i)) roots[comm[i]].push(i);
  const bdir = new Float32Array(N * 3);
  for (let c = 0; c < C; c++) {
    const rs = roots[c].sort((a, b) => bsize[b] - bsize[a]); const n = rs.length;
    const rot = rnd() * 6.283;
    rs.forEach((r, k) => {
      const y = 1 - 2 * (k + 0.5) / n, rr = Math.sqrt(1 - y * y), th = k * 2.39996323 + rot;
      bdir[r * 3] = Math.cos(th) * rr; bdir[r * 3 + 1] = y * 0.8; bdir[r * 3 + 2] = Math.sin(th) * rr;
    });
  }
  const yMin = 2011, ySpan = 15;
  const pos = new Float32Array(N * 3), tgt = new Float32Array(N * 3);
  const cnt = new Float64Array(C);
  const role = new Uint8Array(N);      // 0 knot, 1 filament, 2 wall
  for (let i = 0; i < N; i++) {
    const a = comm[i];
    let x, y, z;
    if (isTop(i)) { x = y = z = 0; }
    else {
      const r = branch[i] >= 0 ? branch[i] : i;
      let dx = bdir[r * 3], dy = bdir[r * 3 + 1], dz = bdir[r * 3 + 2];
      const spread = r === i ? 0.08 : 0.38 + 0.05 * Math.min(depth[i], 4);
      dx += gauss() * spread; dy += gauss() * spread; dz += gauss() * spread;
      const l = Math.hypot(dx, dy, dz) || 1; dx /= l; dy /= l; dz /= l;
      const yf = Math.max(0, Math.min(1, (year[i] - yMin) / ySpan));
      const rr = crad[a] * (r === i ? 0.25 + 0.35 * yf : (0.2 + 0.8 * Math.pow(yf, 0.9)) * (0.82 + 0.3 * rnd()));
      x = dx * rr; y = dy * rr; z = dz * rr;
    }
    // other subjects pull the node out along the filaments (and into walls between them)
    cnt.fill(0); let own = 0, oth = 0;
    for (let k = off[i]; k < off[i + 1]; k++) { const c = comm[adj[k]]; if (c === a) own++; else { cnt[c]++; oth++; } }
    if (oth > 0 && !isTop(i)) {
      const tot = own * 1.4 + oth;
      let px = 0, py = 0, pz = 0, nc = 0;
      let wsum = 0;
      for (let c = 0; c < C; c++) if (cnt[c] > 0) {
        nc++;
        const f = Math.min(0.88, cnt[c] / tot) * (0.45 + 0.5 * rnd());
        const q = along(a, c, f) || [(K[c * 3] - K[a * 3]) * f, (K[c * 3 + 1] - K[a * 3 + 1]) * f, (K[c * 3 + 2] - K[a * 3 + 2]) * f];
        const w = cnt[c]; px += q[0] * w; py += q[1] * w; pz += q[2] * w; wsum += w;
      }
      px /= wsum; py /= wsum; pz /= wsum;
      if (nc > 1) { px *= 1.15; py *= 1.15; pz *= 1.15; }       // walls: the sheet between several filaments
      const pl = Math.hypot(px, py, pz);
      const s = 0.3, sg = 3 + 0.03 * pl;
      x = x * s + px + gauss() * sg; y = y * s + py + gauss() * sg; z = z * s + pz + gauss() * sg;
      role[i] = nc > 1 ? 2 : 1;
    }
    tgt[i * 3] = K[a * 3] + x; tgt[i * 3 + 1] = K[a * 3 + 1] + y; tgt[i * 3 + 2] = K[a * 3 + 2] + z;
  }
  pos.set(tgt);

  // ---- 6. a little relaxation: no two marks on top of each other (uniform grid)
  const h = 5.5, dmin = 4.6;
  for (let it = 0; it < 10; it++) {
    const cells = new Map();
    for (let i = 0; i < N; i++) {
      const k = (Math.floor(pos[i * 3] / h) * 73856093) ^ (Math.floor(pos[i * 3 + 1] / h) * 19349663) ^ (Math.floor(pos[i * 3 + 2] / h) * 83492791);
      let l = cells.get(k); if (!l) cells.set(k, (l = [])); l.push(i);
    }
    const disp = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) {
      const cx = Math.floor(pos[i * 3] / h), cy = Math.floor(pos[i * 3 + 1] / h), cz = Math.floor(pos[i * 3 + 2] / h);
      for (let ox = -1; ox <= 1; ox++) for (let oy = -1; oy <= 1; oy++) for (let oz = -1; oz <= 1; oz++) {
        const l = cells.get(((cx + ox) * 73856093) ^ ((cy + oy) * 19349663) ^ ((cz + oz) * 83492791)); if (!l) continue;
        for (const j of l) {
          if (j <= i) continue;
          const dx = pos[i * 3] - pos[j * 3], dy = pos[i * 3 + 1] - pos[j * 3 + 1], dz = pos[i * 3 + 2] - pos[j * 3 + 2];
          const d2 = dx * dx + dy * dy + dz * dz; if (d2 >= dmin * dmin) continue;
          const d = Math.sqrt(d2) || 0.01, f = (dmin - d) / d * 0.5;
          disp[i * 3] += dx * f; disp[i * 3 + 1] += dy * f; disp[i * 3 + 2] += dz * f;
          disp[j * 3] -= dx * f; disp[j * 3 + 1] -= dy * f; disp[j * 3 + 2] -= dz * f;
        }
      }
    }
    for (let i = 0; i < N * 3; i++) pos[i] += disp[i] * 0.8 + (tgt[i] - pos[i]) * 0.08;
  }

  // ---- 7. voids: the largest empty spheres the backbone encloses
  const segP = (px, py, pz, ax, ay, az, bx, by, bz) => {
    const vx = bx - ax, vy = by - ay, vz = bz - az;
    const t = Math.max(0, Math.min(1, ((px - ax) * vx + (py - ay) * vy + (pz - az) * vz) / (vx * vx + vy * vy + vz * vz)));
    return Math.hypot(px - ax - vx * t, py - ay - vy * t, pz - az - vz * t);
  };
  const segD = (px, py, pz, a, b) => {
    const ax = K[a * 3], ay = K[a * 3 + 1], az = K[a * 3 + 2];
    const vx = K[b * 3] - ax, vy = K[b * 3 + 1] - ay, vz = K[b * 3 + 2] - az;
    const t = Math.max(0, Math.min(1, ((px - ax) * vx + (py - ay) * vy + (pz - az) * vz) / (vx * vx + vy * vy + vz * vz)));
    return Math.hypot(px - ax - vx * t, py - ay - vy * t, pz - az - vz * t);
  };
  const field = (px, py, pz) => {
    let f = Infinity;
    for (let c = 0; c < C; c++) f = Math.min(f, Math.hypot(px - K[c * 3], py - K[c * 3 + 1], pz - K[c * 3 + 2]) - crad[c]);
    for (let k = 0; k < bbList.length; k++) {
      const [a, b] = bbList[k];
      f = Math.min(f, segP(px, py, pz, K[a * 3], K[a * 3 + 1], K[a * 3 + 2], bends[k * 3], bends[k * 3 + 1], bends[k * 3 + 2]) - 14);
      f = Math.min(f, segP(px, py, pz, bends[k * 3], bends[k * 3 + 1], bends[k * 3 + 2], K[b * 3], K[b * 3 + 1], K[b * 3 + 2]) - 14);
    }
    return f;
  };
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let c = 0; c < C; c++) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], K[c * 3 + k]); hi[k] = Math.max(hi[k], K[c * 3 + k]); }
  const G = 22, F = new Float32Array(G * G * G);
  const at = (ix, k) => lo[k] + (hi[k] - lo[k]) * (0.04 + 0.92 * ix / (G - 1));
  for (let x = 0; x < G; x++) for (let y = 0; y < G; y++) for (let z = 0; z < G; z++) F[(x * G + y) * G + z] = field(at(x, 0), at(y, 1), at(z, 2));
  const cands = [];
  for (let x = 1; x < G - 1; x++) for (let y = 1; y < G - 1; y++) for (let z = 1; z < G - 1; z++) {
    const v = F[(x * G + y) * G + z]; if (v <= Lf * 0.3) continue;
    let max = true;
    for (let ox = -1; ox <= 1 && max; ox++) for (let oy = -1; oy <= 1 && max; oy++) for (let oz = -1; oz <= 1 && max; oz++) {
      if ((ox | oy | oz) && F[((x + ox) * G + y + oy) * G + z + oz] > v) max = false;
    }
    if (max) cands.push([at(x, 0), at(y, 1), at(z, 2), v]);
  }
  cands.sort((p, q) => q[3] - p[3]);
  const voids = [];
  for (const [px, py, pz, r] of cands) {
    if (voids.length >= 7) break;
    // enclosed: knots on several sides
    const ks = Array.from({ length: C }, (_, c) => c).map((c) => {
      const dx = K[c * 3] - px, dy = K[c * 3 + 1] - py, dz = K[c * 3 + 2] - pz, d = Math.hypot(dx, dy, dz);
      return { c, d, s: d - crad[c], u: [dx / d, dy / d, dz / d] };
    }).sort((p, q) => p.s - q.s);
    const near = ks.filter((k) => k.s < r * 1.7).slice(0, 8);
    if (near.length < 4) continue;
    const m = [0, 1, 2].map((k) => near.reduce((s, n) => s + n.u[k], 0) / near.length);
    if (Math.hypot(...m) > 0.5) continue;
    if (voids.some((v) => Math.hypot(v.p[0] - px, v.p[1] - py, v.p[2] - pz) < (v.r + r) * 0.9)) continue;
    // name: the most opposed pair of bounding subjects that never meet (else the fewest relations)
    let best = null;
    for (let i = 0; i < near.length; i++) for (let j = i + 1; j < near.length; j++) {
      const A = near[i], B = near[j], w = W[A.c * C + B.c];
      const opp = -(A.u[0] * B.u[0] + A.u[1] * B.u[1] + A.u[2] * B.u[2]);
      if (opp < 0.2) continue;
      const s = (w === 0 ? 10 : -Math.log2(1 + w)) + opp * 2 + 0.15 * Math.log(size[A.c] * size[B.c]);
      if (!best || s > best.s) best = { a: A.c, b: B.c, w, s };
    }
    if (!best) continue;
    let never = 0;
    for (let i = 0; i < near.length; i++) for (let j = i + 1; j < near.length; j++) if (W[near[i].c * C + near[j].c] === 0) never++;
    voids.push({ p: [px, py, pz], r, a: best.a, b: best.b, w: best.w, never, bounds: near.map((n) => n.c) });
  }

  // ---- 8. rotate to principal axes (broadest across the plate), centre on the knots
  const cen = [0, 0, 0];
  for (let c = 0; c < C; c++) for (let k = 0; k < 3; k++) cen[k] += K[c * 3 + k] / C;
  const M = new Float64Array(9);
  for (let i = 0; i < N; i++) {
    const v = [pos[i * 3] - cen[0], pos[i * 3 + 1] - cen[1], pos[i * 3 + 2] - cen[2]];
    for (let r = 0; r < 3; r++) for (let s = 0; s < 3; s++) M[r * 3 + s] += v[r] * v[s];
  }
  const ev = jacobi3(M);
  const tr = (x, y, z) => { x -= cen[0]; y -= cen[1]; z -= cen[2]; return [ev[0][0] * x + ev[0][1] * y + ev[0][2] * z, ev[1][0] * x + ev[1][1] * y + ev[1][2] * z, ev[2][0] * x + ev[2][1] * y + ev[2][2] * z]; };
  for (let i = 0; i < N; i++) { const q = tr(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]); pos[i * 3] = q[0]; pos[i * 3 + 1] = q[1]; pos[i * 3 + 2] = q[2]; }
  const cent = new Float32Array(C * 3);
  for (let c = 0; c < C; c++) { const q = tr(K[c * 3], K[c * 3 + 1], K[c * 3 + 2]); cent.set(q, c * 3); }
  for (const v of voids) v.p = tr(...v.p);
  for (let j = 0; j < bends.length / 3; j++) { const q = tr(bends[j * 3], bends[j * 3 + 1], bends[j * 3 + 2]); bends[j * 3] = q[0]; bends[j * 3 + 1] = q[1]; bends[j * 3 + 2] = q[2]; }
  // the hub sits exactly at its knot
  for (let c = 0; c < C; c++) if (hub[c] >= 0) pos.set(cent.subarray(c * 3, c * 3 + 3), hub[c] * 3);

  let R = 0; const ax_ = [[], [], []];
  for (let i = 0; i < N; i++) {
    R = Math.max(R, Math.hypot(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]));
    if ((i & 3) === 0) for (let k = 0; k < 3; k++) ax_[k].push(Math.abs(pos[i * 3 + k]));
  }
  const ext = ax_.map((a) => { a.sort((p, q) => p - q); return a[Math.floor(a.length * 0.97)]; });
  return {
    pos, cent, crad, R, ext, role, voids, bb: Uint8Array.from(bb), routes: Int32Array.from(routes), routeStride: STRIDE,
    bends: Float32Array.from(bends), bbList,
    Lf, ms: performance.now() - t0,
  };
}

function jacobi3(m) {
  const a = [[m[0], m[1], m[2]], [m[3], m[4], m[5]], [m[6], m[7], m[8]]];
  const v = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (let sweep = 0; sweep < 30; sweep++) {
    for (const [p, q] of [[0, 1], [0, 2], [1, 2]]) {
      if (Math.abs(a[p][q]) < 1e-12) continue;
      const th = 0.5 * Math.atan2(2 * a[p][q], a[q][q] - a[p][p]);
      const c = Math.cos(th), s = Math.sin(th);
      for (let k = 0; k < 3; k++) { const akp = a[k][p], akq = a[k][q]; a[k][p] = c * akp - s * akq; a[k][q] = s * akp + c * akq; }
      for (let k = 0; k < 3; k++) { const apk = a[p][k], aqk = a[q][k]; a[p][k] = c * apk - s * aqk; a[q][k] = s * apk + c * aqk; }
      for (let k = 0; k < 3; k++) { const vkp = v[k][p], vkq = v[k][q]; v[k][p] = c * vkp - s * vkq; v[k][q] = s * vkp + c * vkq; }
    }
  }
  const idx = [0, 1, 2].sort((i, j) => a[j][j] - a[i][i]);
  return idx.map((i) => [v[0][i], v[1][i], v[2][i]]);
}
