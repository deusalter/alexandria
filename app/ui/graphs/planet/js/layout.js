// layout.js — copied from relief: the corpus as massifs, summits and records in each massif's own plane (planet.js lays those planes on the sphere).
import { FIRST_YEAR, LAST_YEAR } from '../../years.js';
// Pure CPU, deterministic. World units: 1 unit ≈ one chain on the survey; y grows downward (like the screen).

export const KIND_NAMES = ['contains', 'wrote', 'annotates', 'echoes', 'cites', 'recalls', 'drafts', 'inferred', 'bridges', 'links'];
export const PROV_NAMES = ['book', 'human', 'claude', 'codex', 'antigravity'];
export const TYPE_NAMES = ['work', 'author', 'passage', 'note', 'memory', 'scene', 'character', 'motif', 'hypothesis', 'discovery'];
export const KIND = Object.fromEntries(KIND_NAMES.map((k, i) => [k, i]));

// three smoothing scales of the land: a league (massifs), a furlong (hills), a chain (knolls)
export const SCALES = [{ sigma: 46, amp: 0.5, div: 4 }, { sigma: 14, amp: 1.0, div: 2 }, { sigma: 3.4, amp: 1.5, div: 1 }];

function mulberry32(a) { return function () { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

export function buildWorld(A, { n = 5000, seed = 1 } = {}) {
  const T = {}; let tt = performance.now();
  const lap = (k) => { const now = performance.now(); T[k] = +(now - tt).toFixed(1); tt = now; };
  const g = A.makeGraph({ nodes: n, seed });
  const t = A.graphToTyped(g);
  lap('graph');
  const N = g.nodes.length, E = g.edges.length, C = g.clusters.length;
  const rand = mulberry32(seed * 7919 + 17);
  const src = new Uint32Array(E), dst = new Uint32Array(E);
  for (let e = 0; e < E; e++) { src[e] = t.edges[2 * e]; dst[e] = t.edges[2 * e + 1]; }
  const cl = t.nodeCluster, deg = t.nodeDegree, type = t.nodeType, prov = t.nodeProvenance, year = t.nodeYear.map((y) => Math.min(y, LAST_YEAR));
  const ek = t.edgeKind, ep = t.edgeProvenance, conf = t.edgeConfidence;
  const off = t.adjOffsets, adj = t.adjNeighbors, adjE = t.adjEdges;
  const real = new Uint8Array(N); for (let i = 0; i < N; i++) real[i] = g.nodes[i].ref ? 1 : 0;

  // ---------------------------------------------------------------- scale: keep the walking distance between records constant
  const u = Math.sqrt(Math.max(1, N) / 5000);
  const s = 9; // mean spacing between neighbouring records, in chains

  // ---------------------------------------------------------------- 1. massifs: discs sized by their records, pulled together by shared relations
  const size = new Float32Array(C); for (let i = 0; i < N; i++) size[cl[i]]++;
  const R = new Float32Array(C);
  for (let c = 0; c < C; c++) {
    R[c] = s * Math.pow(Math.max(1, size[c]) / Math.PI, 0.36) * 1.95 + 18;
  }
  // Own work stands prominently in the centre while keeping its tied neighbours close around it.
  let maxOtherR = 0;
  for (let c = 0; c < C; c++) if (!g.clusters[c]?.ownWork && R[c] > maxOtherR) maxOtherR = R[c];
  if (maxOtherR > 0) {
    for (let c = 0; c < C; c++) {
      const ow = g.clusters[c]?.ownWork || 0;
      if (ow === 1) R[c] = Math.max(R[c], maxOtherR * 0.56);
      else if (ow === 2) R[c] = Math.max(R[c], maxOtherR * 0.42);
    }
  }
  const ownPrimary = g.clusters.findIndex((c) => c.ownWork === 1);
  const W = new Float32Array(C * C), extOf = new Float32Array(C);
  for (let e = 0; e < E; e++) { const a = cl[src[e]], b = cl[dst[e]]; if (a !== b) { W[a * C + b]++; W[b * C + a]++; extOf[a]++; extOf[b]++; } }
  let area = 0; for (let c = 0; c < C; c++) area += Math.PI * R[c] * R[c];
  const aspect = 1.62;
  const ay = Math.sqrt(area / 0.62 / Math.PI / aspect), ax = ay * aspect; // ellipse that the land fills about half of
  const cx = new Float32Array(C), cy = new Float32Array(C);
  if (C === 1) {
    cx[0] = 0; cy[0] = 0;
  } else if (C > 1) {
    for (let c = 0; c < C; c++) { cx[c] = c === ownPrimary ? 0 : g.clusters[c].x * ax * 0.95; cy[c] = c === ownPrimary ? 0 : -g.clusters[c].y * ay * 0.95; }
    for (let it = 0; it < 500; it++) {
      const alpha = 1 - it / 500;
      for (let a = 0; a < C; a++) for (let b = a + 1; b < C; b++) {
        let dx = cx[b] - cx[a], dy = cy[b] - cy[a]; const d = Math.hypot(dx, dy) + 1e-6; dx /= d; dy /= d;
        const gap = 18 + 0.06 * (R[a] + R[b]);            // a basin between every two massifs
        const min = R[a] + R[b] + gap;
        let f = 0;
        if (d < min) f -= (min - d) * 0.5;
        else f += alpha * 0.0015 * Math.min(W[a * C + b], 60) * (d - min) * 30 / (30 + Math.min(size[a], size[b]));
        const denomS = (size[a] + size[b]) || 1;
        const ma = a === ownPrimary ? 0 : b === ownPrimary ? 1 : size[b] / denomS, mb = a === ownPrimary ? 1 : b === ownPrimary ? 0 : 1 - ma;
        cx[a] += dx * f * ma; cy[a] += dy * f * ma; cx[b] -= dx * f * mb; cy[b] -= dy * f * mb;
      }
      for (let c = 0; c < C; c++) {                       // confine to the ellipse
        if (c === ownPrimary) { cx[c] = 0; cy[c] = 0; continue; }
        const rx = Math.max(1, ax - R[c]), ry = Math.max(1, ay - R[c]);
        const q = Math.hypot(cx[c] / rx, cy[c] / ry);
        if (q > 1) { cx[c] /= q; cy[c] /= q; }
      }
    }
  }
  lap('massifs');

  // ---------------------------------------------------------------- 2. summits within each massif: hubs and what gathers around them
  const members = Array.from({ length: C }, () => []);
  for (let i = 0; i < N; i++) members[cl[i]].push(i);
  for (const m of members) m.sort((a, b) => deg[b] - deg[a] || a - b);
  const head = new Int32Array(N).fill(-1);      // which summit's slopes a record lies on
  const heads = [];                              // [{ node, cluster, count, x, y, r }]
  const headsOf = Array.from({ length: C }, () => []);
  const KPRI = [6, 5, 4, 2, 3, 2, 3, 1, 0];      // kind preference when a record touches two summits
  for (let c = 0; c < C; c++) {
    const m = members[c];
    if (!m.length) continue;
    const hs = [];
    const works = m.filter((i) => type[i] === 0), several = works.length > 1;   // m has the best tied first
    if (works.length) { m.splice(m.indexOf(works[0]), 1); m.unshift(works[0]); }   // a book before its chapters, however well tied they are
    if (m.length >= 16 && !several) {
      // Real works have one high-degree work hub plus sequential chapters (degree 2-6);
      // divide larger works into natural sections so each continent forms ridges and spurs rather than a single cone.
      const k = Math.max(2, Math.min(8, Math.round(Math.sqrt(m.length) * 0.42)));
      hs.push(m[0]);
      head[m[0]] = m[0];
      const rest = m.slice(1).sort((a, b) => a - b);
      const chunk = rest.length / k;
      for (let j = 0; j < k; j++) {
        const s0 = Math.floor(j * chunk), s1 = j === k - 1 ? rest.length : Math.floor((j + 1) * chunk);
        if (s0 >= s1) continue;
        let hNode = m[0];
        if (j > 0) {
          const mid = (s0 + s1 - 1) * 0.5;
          let best = rest[s0], bestScore = -Infinity;
          for (let p = s0; p < s1; p++) {
            const ni = rest[p];
            const score = deg[ni] * 10 - Math.abs(p - mid) * 0.05;
            if (score > bestScore) { bestScore = score; best = ni; }
          }
          hNode = best;
          hs.push(hNode);
        }
        for (let p = s0; p < s1; p++) head[rest[p]] = hNode;
      }
      for (const h of hs) { const o = { node: h, cluster: c, count: 0, members: [] }; heads.push(o); headsOf[c].push(o); }
      continue;
    }
    const k = Math.max(1, Math.min(22, Math.round(m.length / 48)));
    if (several) hs.push(...works.slice(0, 24));   // a summit for each book, and its chapters round it
    else for (const i of m) { if (hs.length >= k) break; if (hs.length === 0 || deg[i] >= 9) hs.push(i); }
    for (const h of hs) { head[h] = h; }
    // level 1: direct relations, preferring containment and the more specific summit
    const best = new Map();
    for (const h of hs) {
      for (let q = off[h]; q < off[h + 1]; q++) {
        const j = adj[q]; if (cl[j] !== c || head[j] === j) continue;
        const score = KPRI[ek[adjE[q]]] * 1000 - deg[h];
        const b = best.get(j); if (!b || score > b[1]) best.set(j, [h, score]);
      }
    }
    let frontier = [];
    for (const [j, [h]] of best) { head[j] = h; frontier.push(j); }
    // further levels: breadth-first through the massif
    while (frontier.length) {
      const next = [];
      for (const v of frontier) for (let q = off[v]; q < off[v + 1]; q++) { const j = adj[q]; if (cl[j] === c && head[j] < 0) { head[j] = head[v]; next.push(j); } }
      frontier = next;
    }
    for (const i of m) if (head[i] < 0) head[i] = hs[0];
    for (const h of hs) { const o = { node: h, cluster: c, count: 0, members: [] }; heads.push(o); headsOf[c].push(o); }
  }
  const headIndex = new Int32Array(N).fill(-1);
  heads.forEach((h, k) => { headIndex[h.node] = k; });
  for (let i = 0; i < N; i++) { const h = heads[headIndex[head[i]]]; h.count++; h.members.push(i); }
  lap('summits');

  // ---------------------------------------------------------------- 3. place summits: the main one at the centre, spurs reaching toward related massifs
  const GA = Math.PI * (3 - Math.sqrt(5));
  for (let c = 0; c < C; c++) {
    const hs = headsOf[c];
    hs.forEach((h, k) => {
      h.r = s * Math.sqrt(h.count / Math.PI) * 0.85 + 5;
      // direction: toward the massif its records relate to most outside home
      let vx = 0, vy = 0;
      for (const i of h.members) for (let q = off[i]; q < off[i + 1]; q++) { const j = adj[q], cj = cl[j]; if (cj !== c) { const dx = cx[cj] - cx[c], dy = cy[cj] - cy[c], d = Math.hypot(dx, dy) + 1e-6; vx += dx / d; vy += dy / d; } }
      let th = Math.atan2(vy, vx);
      if (Math.hypot(vx, vy) < 0.5) th = k * GA + c;
      h.th = th;
      if (k === 0) { h.x = cx[c]; h.y = cy[c]; }
      else { const d = (R[c] - h.r) * (0.45 + 0.4 * Math.min(1, k / hs.length)); h.x = cx[c] + Math.cos(th) * d; h.y = cy[c] + Math.sin(th) * d; }
    });
    for (let it = 0; it < 160; it++) {
      for (let a = 0; a < hs.length; a++) for (let b = a + 1; b < hs.length; b++) {
        const A0 = hs[a], B0 = hs[b];
        let dx = B0.x - A0.x, dy = B0.y - A0.y; const d = Math.hypot(dx, dy) + 1e-6; dx /= d; dy /= d;
        const min = (A0.r + B0.r) * 1.04 + 6;
        if (d < min) { const f = (min - d) * 0.5; const ma = a === 0 ? 0 : 0.5, mb = a === 0 ? 1 : 0.5; A0.x -= dx * f * ma; A0.y -= dy * f * ma; B0.x += dx * f * mb; B0.y += dy * f * mb; }
      }
      for (let k = 1; k < hs.length; k++) {
        const h = hs[k]; const dx = h.x - cx[c], dy = h.y - cy[c], d = Math.hypot(dx, dy) + 1e-6, lim = R[c] - h.r * 0.7;
        if (d > lim) { h.x = cx[c] + dx / d * lim; h.y = cy[c] + dy / d * lim; }
      }
    }
  }

  // ---------------------------------------------------------------- 4. records: a gaussian scatter around their summit, hubs at its crown
  const x = new Float32Array(N), y = new Float32Array(N);
  for (const h of heads) {
    const m = h.members.slice().sort((a, b) => (a === h.node ? -1 : b === h.node ? 1 : deg[b] - deg[a] || a - b));
    const n0 = m.length;
    m.forEach((i, k) => {
      if (k === 0) { x[i] = h.x; y[i] = h.y; return; }
      const uq = (k + 0.5) / (n0 + 0.5);
      const r = h.r * 0.56 * Math.sqrt(-2 * Math.log(1 - uq * 0.95)) * (0.85 + 0.3 * rand());
      const th = k * GA + h.node * 0.37 + (rand() - 0.5) * 0.6;
      x[i] = h.x + Math.cos(th) * r; y[i] = h.y + Math.sin(th) * r;
    });
  }
  relax(N, x, y, head, deg, { iters: 30, minD: s * 0.55 });
  lap('records');

  // ---------------------------------------------------------------- bounds and the survey sheet
  let minx = Infinity, maxx = -Infinity, miny = Infinity, maxy = -Infinity;
  for (let i = 0; i < N; i++) { if (x[i] < minx) minx = x[i]; if (x[i] > maxx) maxx = x[i]; if (y[i] < miny) miny = y[i]; if (y[i] > maxy) maxy = y[i]; }
  if (N === 0 || !isFinite(minx)) { minx = -100; maxx = 100; miny = -62.5; maxy = 62.5; }
  const pad = 150 * u + 60;
  let sheet = { minx: minx - pad, maxx: maxx + pad, miny: miny - pad, maxy: maxy + pad };
  // make the sheet 16:10 so the far view is land to the edges
  { const w = sheet.maxx - sheet.minx, hgt = sheet.maxy - sheet.miny, want = 1.6;
    if (w / hgt < want) { const add = (hgt * want - w) / 2; sheet.minx -= add; sheet.maxx += add; }
    else { const add = (w / want - hgt) / 2; sheet.miny -= add; sheet.maxy += add; } }
  sheet.w = sheet.maxx - sheet.minx; sheet.h = sheet.maxy - sheet.miny;
  const land = { minx, maxx, miny, maxy };

  // node weight for the land: a record raises the ground by its relations
  const nw = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const ow = g.clusters[cl[i]]?.ownWork || 0;
    nw[i] = (1 + 0.5 * Math.pow(deg[i], 0.62)) * (ow === 1 ? 1.85 : ow === 2 ? 1.25 : 1);
  }

  // spatial grid of records (for picking, exact heights, view queries)
  const grid = makeGrid(N, x, y, sheet, 24);

  const world = {
    g, t, A, N, E, C, src, dst, cl, deg, type, prov, year, real, ek, ep, conf, off, adj, adjE,
    x, y, nw, head, headIndex, heads, headsOf, size, R, cx, cy, W, sheet, land, grid, u, s, timings: T,
  };
  return world;
}

function relax(N, x, y, head, deg, { iters, minD }) {
  if (N <= 1) return;
  const cell = minD * 1.5, inv = 1 / cell, next = new Int32Array(N);
  for (let it = 0; it < iters; it++) {
    let minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity;
    for (let i = 0; i < N; i++) { if (x[i] < minx) minx = x[i]; if (x[i] > maxx) maxx = x[i]; if (y[i] < miny) miny = y[i]; if (y[i] > maxy) maxy = y[i]; }
    const gw = Math.floor((maxx - minx) * inv) + 1, gh = Math.floor((maxy - miny) * inv) + 1;
    const hd = new Int32Array(gw * gh).fill(-1);
    for (let i = 0; i < N; i++) { const ci = Math.floor((x[i] - minx) * inv) + gw * Math.floor((y[i] - miny) * inv); next[i] = hd[ci]; hd[ci] = i; }
    const step = 0.5 * (1 - it / iters) + 0.1;
    for (let i = 0; i < N; i++) {
      const gx = Math.floor((x[i] - minx) * inv), gy = Math.floor((y[i] - miny) * inv);
      for (let oy = -1; oy <= 1; oy++) { const yy = gy + oy; if (yy < 0 || yy >= gh) continue;
        for (let ox = -1; ox <= 1; ox++) { const xx = gx + ox; if (xx < 0 || xx >= gw) continue;
          for (let j = hd[xx + gw * yy]; j >= 0; j = next[j]) {
            if (j <= i) continue;
            let dx = x[j] - x[i], dy = y[j] - y[i]; let d = Math.hypot(dx, dy);
            if (d >= minD) continue;
            if (d < 1e-4) { dx = ((i * 7) % 5) - 2.1; dy = ((j * 3) % 5) - 1.9; d = Math.hypot(dx, dy); }
            const f = (minD - d) / d * 0.5 * step;
            // a summit's own record does not move
            const hi = head[i] === i ? 0 : 1, hj = head[j] === j ? 0 : 1, tot = hi + hj || 1;
            x[i] -= dx * f * hi * 2 / tot; y[i] -= dy * f * hi * 2 / tot; x[j] += dx * f * hj * 2 / tot; y[j] += dy * f * hj * 2 / tot;
          } } }
    }
  }
}

export function makeGrid(N, x, y, sheet, cell) {
  const gw = Math.ceil(sheet.w / cell) + 1, gh = Math.ceil(sheet.h / cell) + 1;
  const count = new Uint32Array(gw * gh + 1);
  const ci = new Uint32Array(N);
  for (let i = 0; i < N; i++) { const gx = Math.min(gw - 1, Math.max(0, Math.floor((x[i] - sheet.minx) / cell))), gy = Math.min(gh - 1, Math.max(0, Math.floor((y[i] - sheet.miny) / cell))); ci[i] = gx + gw * gy; count[ci[i] + 1]++; }
  for (let k = 0; k < gw * gh; k++) count[k + 1] += count[k];
  const items = new Uint32Array(N), fill = count.slice(0, gw * gh);
  for (let i = 0; i < N; i++) items[fill[ci[i]]++] = i;
  return {
    cell, gw, gh, start: count, items,
    query(x0, y0, x1, y1, fn) {
      const a = Math.max(0, Math.floor((x0 - sheet.minx) / cell)), b = Math.min(gw - 1, Math.floor((x1 - sheet.minx) / cell));
      const c = Math.max(0, Math.floor((y0 - sheet.miny) / cell)), d = Math.min(gh - 1, Math.floor((y1 - sheet.miny) / cell));
      for (let gy = c; gy <= d; gy++) for (let gx = a; gx <= b; gx++) { const k = gx + gw * gy; for (let q = count[k]; q < count[k + 1]; q++) fn(items[q]); }
    },
  };
}

// ---------------------------------------------------------------- the land, as the CPU knows it (same formula as the GPU splat)
// H(p) = Σ_scales amp · Σ_i w_i · exp(-|p - x_i|² / 2σ²);  elevation e = sqrt(H / Href)
export function heightAt(world, px, py) {
  const { x, y, nw, grid } = world; const u = world.u;
  let H = 0;
  const S0 = SCALES[0].sigma * u, rr = S0 * 3;
  const inv = SCALES.map((sc) => -1 / (2 * (sc.sigma * u) ** 2)), cut = SCALES.map((sc) => (3 * sc.sigma * u) ** 2);
  grid.query(px - rr, py - rr, px + rr, py + rr, (i) => {
    const dx = x[i] - px, dy = y[i] - py, d2 = dx * dx + dy * dy;
    for (let k = 0; k < 3; k++) if (d2 < cut[k]) H += SCALES[k].amp * nw[i] * Math.exp(d2 * inv[k]);
  });
  return H;
}
export const elevOf = (world, H) => Math.sqrt(Math.max(0, H) / world.Href);

function analyseLand(world) {
  const { N, x, y, nw, sheet, u } = world;
  // analysis grid ~ 3 chains per cell
  const GW = Math.min(640, Math.round(sheet.w / (3.2 * u))), GH = Math.round(GW * sheet.h / sheet.w);
  const cw = sheet.w / GW, chh = sheet.h / GH;
  const Hg = new Float32Array(GW * GH);
  for (let k = 0; k < 3; k++) {
    // each scale on its own grid (coarser for the broad ones), separable gaussians, then bilinear into the fine grid
    const dv = SCALES[k].div, gw = Math.ceil(GW / dv) + 1, gh = Math.ceil(GH / dv) + 1, cwk = cw * dv, chk = chh * dv;
    const sg = SCALES[k].sigma * u, amp = SCALES[k].amp, r = sg * 3, inv = -1 / (2 * sg * sg);
    const Hk = new Float32Array(gw * gh);
    const ex = new Float32Array(256), ey = new Float32Array(256);
    for (let i = 0; i < N; i++) {
      const gx0 = Math.max(0, Math.floor((x[i] - r - sheet.minx) / cwk)), gx1 = Math.min(gw - 1, Math.ceil((x[i] + r - sheet.minx) / cwk));
      const gy0 = Math.max(0, Math.floor((y[i] - r - sheet.miny) / chk)), gy1 = Math.min(gh - 1, Math.ceil((y[i] + r - sheet.miny) / chk));
      for (let gx = gx0; gx <= gx1; gx++) { const dx = sheet.minx + gx * cwk - x[i]; ex[gx - gx0] = Math.exp(dx * dx * inv); }
      for (let gy = gy0; gy <= gy1; gy++) { const dy = sheet.miny + gy * chk - y[i]; ey[gy - gy0] = Math.exp(dy * dy * inv); }
      const wi = amp * nw[i];
      for (let gy = gy0; gy <= gy1; gy++) { const row = gy * gw, wy = wi * ey[gy - gy0]; for (let gx = gx0; gx <= gx1; gx++) Hk[row + gx] += wy * ex[gx - gx0]; }
    }
    for (let gy = 0; gy < GH; gy++) {
      const fy = (gy + 0.5) / dv, y0 = Math.min(gh - 2, Math.floor(fy)), ty = fy - y0;
      for (let gx = 0; gx < GW; gx++) {
        const fx = (gx + 0.5) / dv, x0 = Math.min(gw - 2, Math.floor(fx)), tx = fx - x0;
        Hg[gx + GW * gy] += (Hk[x0 + gw * y0] * (1 - tx) + Hk[x0 + 1 + gw * y0] * tx) * (1 - ty) + (Hk[x0 + gw * (y0 + 1)] * (1 - tx) + Hk[x0 + 1 + gw * (y0 + 1)] * tx) * ty;
      }
    }
  }
  // reference height: the 99.7th percentile of the land under the records
  const hs = new Float32Array(N);
  for (let i = 0; i < N; i++) { const gx = Math.min(GW - 1, Math.floor((x[i] - sheet.minx) / cw)), gy = Math.min(GH - 1, Math.floor((y[i] - sheet.miny) / chh)); hs[i] = Hg[gx + GW * gy]; }
  const sorted = Float32Array.from(hs).sort();
  world.Href = sorted[Math.floor(N * 0.985)] * 1.0;
  const eg = new Float32Array(GW * GH); for (let k = 0; k < GW * GH; k++) eg[k] = Math.sqrt(Hg[k] / world.Href);
  world.agrid = { GW, GH, cw, chh, e: eg };
  // sea level: the land begins where the records' outermost slopes are
  const es = Float32Array.from(hs, (h) => Math.sqrt(h / world.Href)).sort();
  world.seaLevel = Math.max(0.06, es[Math.floor(N * 0.004)] * 0.62);
  world.eTop = 1.0;

  // ---- summits: climb from each head's record to the true local maximum (exact heights)
  for (const h of world.heads) {
    let px = x[h.node], py = y[h.node], hv = heightAt(world, px, py);
    let step = 6 * u, ev = sampleE(world, px, py);
    for (let it = 0; it < 80 && step > 1.2; it++) {
      let best = ev, bx = px, by = py;
      for (let a = 0; a < 8; a++) { const th = a * Math.PI / 4; const qx = px + Math.cos(th) * step, qy = py + Math.sin(th) * step; const v = sampleE(world, qx, qy); if (v > best) { best = v; bx = qx; by = qy; } }
      if (best > ev) { ev = best; px = bx; py = by; } else step *= 0.5;
    }
    hv = heightAt(world, px, py); step = 1.5;
    for (let it = 0; it < 14 && step > 0.1; it++) {
      let best = hv, bx = px, by = py;
      for (let a = 0; a < 8; a++) { const th = a * Math.PI / 4; const qx = px + Math.cos(th) * step, qy = py + Math.sin(th) * step; const v = heightAt(world, qx, qy); if (v > best) { best = v; bx = qx; by = qy; } }
      if (best > hv) { hv = best; px = bx; py = by; } else step *= 0.5;
    }
    h.px = px; h.py = py; h.e = elevOf(world, hv);
    // a true summit only if the climb stayed on this summit's own slopes
    h.peak = Math.hypot(px - x[h.node], py - y[h.node]) < Math.max(10 * u, h.r * 0.55);
  }
  // two summits that climbed to the same crown: the larger keeps it
  for (const a of world.heads) for (const b of world.heads) if (a !== b && a.peak && b.peak && Math.hypot(a.px - b.px, a.py - b.py) < 5 * u) { if (b.count < a.count) b.peak = false; }
  // massif summit = the highest of its heads
  world.massifs = [];
  for (let c = 0; c < world.C; c++) {
    const hs2 = world.headsOf[c]; let top = hs2[0];
    for (const h of hs2) if (h.e > top.e) top = h;
    world.massifs.push({ c, top, name: world.g.clusters[c].name, count: world.size[c] });
  }

  // ---- lakes: priority-flood fill; depressions deeper than a contour step hold water
  const filled = priorityFlood(eg, GW, GH, world.seaLevel);
  const lake = new Float32Array(GW * GH);
  for (let k = 0; k < GW * GH; k++) { const d = filled[k] - eg[k]; lake[k] = d > 1e-5 && filled[k] > world.seaLevel ? filled[k] : 0; }
  // keep only lakes of some size (connected components)
  const lab = new Int32Array(GW * GH).fill(-1); const lakes = [];
  for (let k = 0; k < GW * GH; k++) {
    if (!lake[k] || lab[k] >= 0) continue;
    const id = lakes.length, stack = [k]; lab[k] = id; let n = 0, sx = 0, sy = 0, maxd = 0, deep = k;
    while (stack.length) { const q = stack.pop(); n++; const qx = q % GW, qy = (q / GW) | 0; sx += qx; sy += qy; const d = filled[q] - eg[q]; if (d > maxd) { maxd = d; deep = q; }
      for (const [ox, oy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const nx = qx + ox, ny = qy + oy; if (nx < 0 || ny < 0 || nx >= GW || ny >= GH) continue; const nk = nx + GW * ny; if (lake[nk] && lab[nk] < 0) { lab[nk] = id; stack.push(nk); } } }
    lakes.push({ id, n, level: lake[k], cx: sheet.minx + (sx / n + 0.5) * cw, cy: sheet.miny + (sy / n + 0.5) * chh, depth: maxd, dx: sheet.minx + ((deep % GW) + 0.5) * cw, dy: sheet.miny + (((deep / GW) | 0) + 0.5) * chh });
  }
  const keep = new Set(lakes.filter((l) => l.n * cw * chh > 900 * u * u && l.depth > 0.02).map((l) => l.id));
  for (let k = 0; k < GW * GH; k++) if (lab[k] >= 0 && !keep.has(lab[k])) lake[k] = 0;
  // stand the water a little below its spill point, so the shore never runs out along the outlet saddle (where the analysis grid and the fine surface disagree)
  const drop = lakes.map((l) => Math.min(0.3 * l.depth, 0.012));
  for (let k = 0; k < GW * GH; k++) if (lake[k]) { lake[k] -= drop[lab[k]]; lakes[lab[k]].level = lake[k]; }
  // carry each lake's level a few cells past its edge, so the shore is the smooth line e = level, not the grid
  const lk2 = Float32Array.from(lake);
  for (let pass = 0; pass < 3; pass++) { const src2 = Float32Array.from(lk2); for (let gy = 1; gy < GH - 1; gy++) for (let gx = 1; gx < GW - 1; gx++) { const k = gx + GW * gy; if (src2[k]) continue; let m = 0; for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++) m = Math.max(m, src2[k + ox + GW * oy]); if (m) lk2[k] = m; } }
  world.lakeGrid = lk2;
  // and the depth of standing water (0 outside the basin), so a lake never spills past its outlet
  const dep = new Float32Array(GW * GH); for (let k = 0; k < GW * GH; k++) if (lake[k]) dep[k] = Math.max(0, filled[k] - eg[k]) + 0.004;
  const dep2 = Float32Array.from(dep);
  for (let gy = 1; gy < GH - 1; gy++) for (let gx = 1; gx < GW - 1; gx++) { const k = gx + GW * gy; if (dep[k]) continue; for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++) if (dep[k + ox + GW * oy]) dep2[k] = 0.004; }
  world.lakeDepth = dep2;
  world.lakes = lakes.filter((l) => keep.has(l.id));
  // which massifs each lake lies between (the two nearest summits)
  for (const l of world.lakes) {
    const ds = world.massifs.map((m) => [Math.hypot(m.top.px - l.cx, m.top.py - l.cy) - world.R[m.c], m.c]).sort((a, b) => a[0] - b[0]);
    l.between = [ds[0][1], ds[1][1]];
    // records lying in the water (sparse by definition)
    let cnt = 0; world.grid.query(l.cx - 200, l.cy - 200, l.cx + 200, l.cy + 200, (i) => { const gx = Math.floor((x[i] - sheet.minx) / cw), gy = Math.floor((y[i] - sheet.miny) / chh); if (gx >= 0 && gy >= 0 && gx < GW && gy < GH && lab[gx + GW * gy] === l.id) cnt++; });
    l.records = cnt;
  }
}

function priorityFlood(e, GW, GH, sea) {
  // Barnes et al. priority-flood with a binary heap; edges of the sheet drain to the sea
  const out = Float32Array.from(e); const done = new Uint8Array(GW * GH);
  const heap = new MinHeap(GW * GH);
  for (let gx = 0; gx < GW; gx++) for (const gy of [0, GH - 1]) { const k = gx + GW * gy; if (!done[k]) { done[k] = 1; heap.push(k, out[k]); } }
  for (let gy = 0; gy < GH; gy++) for (const gx of [0, GW - 1]) { const k = gx + GW * gy; if (!done[k]) { done[k] = 1; heap.push(k, out[k]); } }
  // everything below sea level is sea, connected to the edge: seed it too
  for (let k = 0; k < GW * GH; k++) if (!done[k] && e[k] < sea) { done[k] = 1; heap.push(k, out[k]); }
  while (heap.size) {
    const k = heap.pop(); const qx = k % GW, qy = (k / GW) | 0;
    for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++) {
      if (!ox && !oy) continue; const nx = qx + ox, ny = qy + oy; if (nx < 0 || ny < 0 || nx >= GW || ny >= GH) continue;
      const nk = nx + GW * ny; if (done[nk]) continue; done[nk] = 1;
      if (out[nk] < out[k]) out[nk] = out[k];
      heap.push(nk, out[nk]);
    }
  }
  return out;
}

export class MinHeap {
  constructor(cap) { this.k = new Int32Array(cap); this.v = new Float32Array(cap); this.size = 0; }
  push(key, val) {
    let i = this.size++; const K = this.k, V = this.v;
    if (i >= K.length) { const k2 = new Int32Array(K.length * 2); k2.set(K); const v2 = new Float32Array(K.length * 2); v2.set(V); this.k = k2; this.v = v2; return this.push2(i, key, val); }
    return this.push2(i, key, val);
  }
  push2(i, key, val) {
    const K = this.k, V = this.v;
    while (i > 0) { const p = (i - 1) >> 1; if (V[p] <= val) break; K[i] = K[p]; V[i] = V[p]; i = p; }
    K[i] = key; V[i] = val;
  }
  pop() {
    const K = this.k, V = this.v; const top = K[0]; const lk = K[--this.size], lv = V[this.size];
    let i = 0; const n = this.size;
    while (true) { let c = 2 * i + 1; if (c >= n) break; if (c + 1 < n && V[c + 1] < V[c]) c++; if (V[c] >= lv) break; K[i] = K[c]; V[i] = V[c]; i = c; }
    K[i] = lk; V[i] = lv; return top;
  }
  peekVal() { return this.v[0]; }
}

// ---------------------------------------------------------------- routes: the way between two massifs keeps to high ground and crosses at a pass
export function buildRoutes(world) {
  const { C, E, src, dst, cl, ek, ep, massifs, agrid, sheet } = world;
  const t0 = performance.now();
  // pair counts by kind and provenance
  const pairs = new Map();
  for (let e = 0; e < E; e++) {
    let a = cl[src[e]], b = cl[dst[e]]; if (a === b) continue; if (a > b) { const tmp = a; a = b; b = tmp; }
    const key = a * C + b; let p = pairs.get(key);
    if (!p) { p = { a, b, count: 0, kinds: new Uint16Array(KIND_NAMES.length), provs: new Uint16Array(5), edges: [] }; pairs.set(key, p); }
    p.count++; p.kinds[ek[e]]++; p.provs[ep[e]]++; p.edges.push(e);
  }
  const list = [...pairs.values()].sort((p, q) => q.count - p.count);
  // a coarse cost grid (every 2nd analysis cell)
  const S = 2, GW = Math.floor(agrid.GW / S), GH = Math.floor(agrid.GH / S);
  const e2 = new Float32Array(GW * GH);
  for (let gy = 0; gy < GH; gy++) for (let gx = 0; gx < GW; gx++) e2[gx + GW * gy] = agrid.e[gx * S + agrid.GW * gy * S];
  const lakeAt = (gx, gy) => world.lakeGrid[gx * S + agrid.GW * gy * S] > 0;
  const cellW = agrid.cw * S, cellH = agrid.chh * S;
  const toCell = (px, py) => [Math.max(0, Math.min(GW - 1, Math.floor((px - sheet.minx) / cellW))), Math.max(0, Math.min(GH - 1, Math.floor((py - sheet.miny) / cellH)))];
  const cost = new Float32Array(GW * GH);
  for (let k = 0; k < GW * GH; k++) {
    const ev = e2[k], low = Math.max(0, 1 - ev / 0.9);
    cost[k] = 1 + 9 * low * low + (ev < world.seaLevel ? 30 : 0) + (lakeAt(k % GW, (k / GW) | 0) ? 30 : 0);
  }
  const used = new Set(list.map((p) => p.a)); list.forEach((p) => used.add(p.b));
  const dist = new Float32Array(GW * GH), prev = new Int32Array(GW * GH);
  const D8 = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, Math.SQRT2], [1, -1, Math.SQRT2], [-1, 1, Math.SQRT2], [-1, -1, Math.SQRT2]];
  const bySource = new Map(); list.forEach((p) => { if (!bySource.has(p.a)) bySource.set(p.a, []); bySource.get(p.a).push(p); });
  for (const [a, plist] of bySource) {
    const [sx, sy] = toCell(massifs[a].top.px, massifs[a].top.py);
    dist.fill(Infinity); prev.fill(-1);
    const targets = new Map(); for (const p of plist) { const [tx, ty] = toCell(massifs[p.b].top.px, massifs[p.b].top.py); targets.set(tx + GW * ty, p); }
    let remaining = targets.size;
    const heap = new MinHeap(4096); const s0 = sx + GW * sy; dist[s0] = 0; heap.push(s0, 0);
    while (heap.size && remaining > 0) {
      const dk = heap.peekVal(); const k = heap.pop(); if (dk > dist[k]) continue;
      if (targets.has(k)) remaining--;
      const qx = k % GW, qy = (k / GW) | 0;
      for (const [ox, oy, L] of D8) {
        const nx = qx + ox, ny = qy + oy; if (nx < 0 || ny < 0 || nx >= GW || ny >= GH) continue;
        const nk = nx + GW * ny; const nd = dist[k] + L * 0.5 * (cost[k] + cost[nk]);
        if (nd < dist[nk]) { dist[nk] = nd; prev[nk] = k; heap.push(nk, nd); }
      }
    }
    for (const [tk, p] of targets) {
      const path = []; let k = tk; let guard = 0;
      while (k >= 0 && guard++ < 1e5) { path.push(k); if (k === s0) break; k = prev[k]; }
      path.reverse();
      let pts = path.map((q) => [sheet.minx + ((q % GW) + 0.5) * cellW, sheet.miny + (((q / GW) | 0) + 0.5) * cellH]);
      pts[0] = [massifs[a].top.px, massifs[a].top.py]; pts[pts.length - 1] = [massifs[p.b].top.px, massifs[p.b].top.py];
      pts = simplify(pts, cellW * 0.6);
      for (let r = 0; r < 3; r++) pts = chaikin(pts);
      // the pass: the lowest point between the two summits along the way
      let pass = null, low = Infinity;
      for (let q = 2; q < pts.length - 2; q++) { const ev = sampleE(world, pts[q][0], pts[q][1]); if (ev < low) { low = ev; pass = { x: pts[q][0], y: pts[q][1], e: ev, k: q }; } }
      p.pts = pts; p.pass = pass;
    }
  }
  world.routes = list.filter((p) => p.pts);
  world.timings.routes = +(performance.now() - t0).toFixed(1);
}

export function sampleE(world, px, py) {
  const { agrid, sheet } = world;
  const fx = (px - sheet.minx) / agrid.cw - 0.5, fy = (py - sheet.miny) / agrid.chh - 0.5;
  const x0 = Math.max(0, Math.min(agrid.GW - 2, Math.floor(fx))), y0 = Math.max(0, Math.min(agrid.GH - 2, Math.floor(fy)));
  const tx = Math.min(1, Math.max(0, fx - x0)), ty = Math.min(1, Math.max(0, fy - y0));
  const e = agrid.e, W = agrid.GW;
  return (e[x0 + W * y0] * (1 - tx) + e[x0 + 1 + W * y0] * tx) * (1 - ty) + (e[x0 + W * (y0 + 1)] * (1 - tx) + e[x0 + 1 + W * (y0 + 1)] * tx) * ty;
}

function chaikin(p) { if (p.length < 3) return p; const o = [p[0]]; for (let i = 0; i < p.length - 1; i++) { const a = p[i], b = p[i + 1]; o.push([a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25], [a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75]); } o.push(p[p.length - 1]); return o; }
function simplify(p, tol) {
  if (p.length < 3) return p;
  const keep = new Uint8Array(p.length); keep[0] = keep[p.length - 1] = 1;
  const st = [[0, p.length - 1]];
  while (st.length) { const [a, b] = st.pop(); let md = 0, mi = -1; const [ax, ay] = p[a], [bx, by] = p[b]; const L = Math.hypot(bx - ax, by - ay) || 1;
    for (let i = a + 1; i < b; i++) { const d = Math.abs((bx - ax) * (ay - p[i][1]) - (ax - p[i][0]) * (by - ay)) / L; if (d > md) { md = d; mi = i; } }
    if (md > tol && mi > 0) { keep[mi] = 1; st.push([a, mi], [mi, b]); } }
  return p.filter((_, i) => keep[i]);
}

// ---------------------------------------------------------------- strata: the years laid down as rock
// A massif's summit stood at height S_c(y) by the end of year y (counting only records entered by then).
// Ground at elevation e belongs to the first year in which its massif stood that high, so the rock of a
// slope is the history of its massif: low slopes are the oldest years, the crowns the newest, and a young
// massif is young all the way down. Between massifs the year heights are blended by each massif's share of
// the ground (a league-scale smoothing of its records), so a saddle passes smoothly from one history to the next.
export const Y0 = FIRST_YEAR, NY = 16;
export function buildStrata(world) {
  const t0 = performance.now();
  const { N, C, x, y, nw, year, cl, sheet, u, heads, headsOf, grid } = world;
  // 1. year heights of each summit, all years in one pass over its neighbourhood
  const inv = SCALES.map((sc) => -1 / (2 * (sc.sigma * u) ** 2)), cut = SCALES.map((sc) => (3 * sc.sigma * u) ** 2);
  const rr = SCALES[0].sigma * u * 3;
  const headY = heads.map((h) => {
    const acc = new Float64Array(NY);
    grid.query(h.px - rr, h.py - rr, h.px + rr, h.py + rr, (i) => {
      const dx = x[i] - h.px, dy = y[i] - h.py, d2 = dx * dx + dy * dy; let v = 0;
      for (let k = 0; k < 3; k++) if (d2 < cut[k]) v += SCALES[k].amp * nw[i] * Math.exp(d2 * inv[k]);
      acc[Math.max(0, Math.min(NY - 1, year[i] - Y0))] += v;
    });
    for (let k = 1; k < NY; k++) acc[k] += acc[k - 1];
    return Float32Array.from(acc, (H) => elevOf(world, H));
  });
  const Sy = new Float32Array(C * NY);
  for (let c = 0; c < C; c++) for (const h of headsOf[c]) { const a = headY[world.headIndex[h.node]]; for (let k = 0; k < NY; k++) Sy[c * NY + k] = Math.max(Sy[c * NY + k], a[k]); }
  for (let c = 0; c < C; c++) for (let k = 1; k < NY; k++) Sy[c * NY + k] = Math.max(Sy[c * NY + k], Sy[c * NY + k - 1] + 1e-4);
  // 2. each massif's share of the ground: its records deposited on a coarse grid, smoothed at league scale
  const GW = 192, GH = Math.round(GW * sheet.h / sheet.w), cw = sheet.w / GW, chh = sheet.h / GH;
  const share = new Float32Array(C * GW * GH);
  for (let i = 0; i < N; i++) { const gx = Math.min(GW - 1, Math.max(0, Math.floor((x[i] - sheet.minx) / cw))), gy = Math.min(GH - 1, Math.max(0, Math.floor((y[i] - sheet.miny) / chh))); share[cl[i] * GW * GH + gx + GW * gy] += nw[i]; }
  const sg = SCALES[0].sigma * u / cw, R0 = Math.ceil(sg * 3), ker = []; let ks = 0;
  for (let d = -R0; d <= R0; d++) { const v = Math.exp(-d * d / (2 * sg * sg)); ker.push(v); ks += v; }
  for (let d = 0; d < ker.length; d++) ker[d] /= ks;
  const tmp = new Float32Array(GW * GH);
  for (let c = 0; c < C; c++) {
    const g = share.subarray(c * GW * GH, (c + 1) * GW * GH);
    for (let gy = 0; gy < GH; gy++) for (let gx = 0; gx < GW; gx++) { let s = 0; for (let d = -R0; d <= R0; d++) { const xx = gx + d; if (xx >= 0 && xx < GW) s += g[xx + GW * gy] * ker[d + R0]; } tmp[gx + GW * gy] = s; }
    for (let gy = 0; gy < GH; gy++) for (let gx = 0; gx < GW; gx++) { let s = 0; for (let d = -R0; d <= R0; d++) { const yy = gy + d; if (yy >= 0 && yy < GH) s += tmp[gx + GW * yy] * ker[d + R0]; } g[gx + GW * gy] = s; }
  }
  // 3. the blended year heights per cell, 16 per cell (sharpened shares, so each massif keeps its own history)
  const T = new Float32Array(GW * GH * NY);
  let gmean = new Float32Array(NY); { let tw = 0; for (let c = 0; c < C; c++) { const w = world.size[c]; tw += w; for (let k = 0; k < NY; k++) gmean[k] += w * Sy[c * NY + k]; } for (let k = 0; k < NY; k++) gmean[k] /= tw; }
  for (let q = 0; q < GW * GH; q++) {
    let tw = 0; const acc = new Float32Array(NY);
    for (let c = 0; c < C; c++) { let w = share[c * GW * GH + q]; if (w <= 1e-6) continue; w = w * w; tw += w; for (let k = 0; k < NY; k++) acc[k] += w * Sy[c * NY + k]; }
    const o = q * NY;
    if (tw < 1e-9) { for (let k = 0; k < NY; k++) T[o + k] = gmean[k]; continue; }
    for (let k = 0; k < NY; k++) T[o + k] = acc[k] / tw;
  }
  world.strata = { GW, GH, T, Sy };
  // elevations of every record and route point, for the oblique view
  world.er = new Float32Array(N); for (let i = 0; i < N; i++) world.er[i] = sampleE(world, x[i], y[i]);
  for (const r of world.routes || []) r.pe = r.pts.map((p) => sampleE(world, p[0], p[1]));
  world.timings.strata = +(performance.now() - t0).toFixed(1);
}
// the year (0..15, fractional) in which the ground at (px, py, e) was laid down
export function yearAt(world, px, py, e) {
  const { GW, GH, T } = world.strata, sh = world.sheet;
  const gx = Math.max(0, Math.min(GW - 1, Math.round((px - sh.minx) / sh.w * GW - 0.5))), gy = Math.max(0, Math.min(GH - 1, Math.round((py - sh.miny) / sh.h * GH - 0.5)));
  const o = (gx + GW * gy) * NY; let k = 0; while (k < NY - 1 && T[o + k] < e) k++; return k;
}
