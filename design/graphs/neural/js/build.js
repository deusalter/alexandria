// build.js — layout + fibre geometry for the Neural plate. Pure JS, no DOM, deterministic.
//
// Layout: every cluster is a nucleus (disc) or, for the largest few, a curved cortical band.
// Inside each, cells are laminated by KIND (hubs deepest, then works, the dense granular layer of
// passages, scenes, memories, notes, and the agents' material at the margin). Within a lamina the
// angular order is chosen so that a cell sits toward its neighbours (barycentric sorting).
//
// Fibres: every edge becomes one polyline. Intra-cluster edges are re-routed as dendritic arbours
// of their higher-degree end (shared trunks that bifurcate; every tip ends at a real neighbour).
// Inter-cluster edges leave through a port on the nucleus surface and travel in tracts (fascicles)
// shared by every edge between the same pair of nuclei; `bridges` get their own golden tracts.

export const KIND = { contains: 0, wrote: 1, annotates: 2, echoes: 3, cites: 4, recalls: 5, drafts: 6, inferred: 7, bridges: 8 };
export const TYPE = { work: 0, author: 1, passage: 2, note: 3, memory: 4, scene: 5, character: 6, motif: 7, hypothesis: 8, discovery: 9 };
export const PROV = { book: 0, human: 1, claude: 2, codex: 3, antigravity: 4 };

const S = 10;                       // nominal spacing between cells, world units
const GOLD = 0.6180339887498949;

export function mulberry32(a) {
  return function () {
    a |= 0; a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
function hash2(ix, iy) {
  let h = (Math.imul(ix | 0, 374761393) + Math.imul(iy | 0, 668265263)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177); h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
function vnoise(x, y) {
  const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy), b = hash2(ix + 1, iy), c = hash2(ix, iy + 1), d = hash2(ix + 1, iy + 1);
  return (a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy) * 2 - 1;
}
const angWrap = (a) => { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; };

// lamina by node type / provenance (0 = deepest)
function laminaOf(type, prov, hub) {
  if (hub) return 0;
  switch (type) {
    case TYPE.work: case TYPE.author: case TYPE.motif: return 1;
    case TYPE.passage: return 2;
    case TYPE.scene: case TYPE.character: return 3;
    case TYPE.memory: return 4;
    case TYPE.note: return prov >= 2 ? 6 : 5;
    default: return 6;                       // hypothesis, discovery
  }
}
const LAM_DENS = [7.0, 1.5, 0.62, 1.15, 1.0, 1.35, 1.7];   // area per cell, in S²
export const LAMINA_NAMES = ['hub', 'works', 'granular', 'scenes', 'memories', 'notes', 'agents'];

export function buildWorld(A, opts = {}) {
  const T0 = performance.now();
  const N0 = opts.n ?? 5000, seed = opts.seed ?? 1;
  const g = A.makeGraph({ nodes: N0, seed });
  const t = A.graphToTyped(g);
  const tGen = performance.now() - T0;
  const N = t.nodeCount, E = t.edgeCount, C = t.clusterCount;
  const cl = t.nodeCluster, deg = t.nodeDegree, type = t.nodeType, prov = t.nodeProvenance, wgt = t.nodeWeight;
  const src = new Uint32Array(E), dst = new Uint32Array(E);
  for (let e = 0; e < E; e++) { src[e] = t.edges[2 * e]; dst[e] = t.edges[2 * e + 1]; }
  const ek = t.edgeKind;
  const rng = mulberry32(seed * 7919 + 13);

  // ---------------------------------------------------------------- clusters, hubs, laminae
  const members = Array.from({ length: C }, () => []);
  for (let i = 0; i < N; i++) members[cl[i]].push(i);
  const isHub = new Uint8Array(N), purk = new Uint8Array(N), giant = new Uint8Array(N);
  const degSorted = Array.from(deg).sort((a, b) => b - a);
  const purkT = Math.max(36, degSorted[Math.floor(N * 0.006)]);
  const aOff = t.adjOffsets, aNb = t.adjNeighbors, aEd = t.adjEdges;
  const intra = new Uint16Array(N);
  for (let e = 0; e < E; e++) if (cl[src[e]] === cl[dst[e]]) { intra[src[e]]++; intra[dst[e]]++; }
  const topOf = new Int32Array(C);
  for (let c = 0; c < C; c++) {
    const m = members[c].slice().sort((a, b) => deg[b] - deg[a] || a - b);
    topOf[c] = m[0];
    const maxH = Math.max(1, Math.min(7, Math.round(m.length / 110)));
    for (let k = 0; k < m.length && k < maxH; k++) if (k === 0 || deg[m[k]] >= 22) isHub[m[k]] = 1;
  }
  for (let i = 0; i < N; i++) if (deg[i] >= purkT) purk[i] = 1;
  const lam = new Uint8Array(N);
  for (let i = 0; i < N; i++) lam[i] = laminaOf(type[i], prov[i], isHub[i]);
  const bySize = Array.from({ length: C }, (_, c) => c).sort((a, b) => members[b].length - members[a].length);
  // the great cells: the first hub of each of the largest nuclei, drawn monumental, with the whole
  // nucleus folded into lobes round the crown of its dendritic tree
  const isBand = new Uint8Array(C);
  { let nb = 0; for (const c of bySize) if (nb < 3 && members[c].length >= 0.07 * N) { isBand[c] = 1; nb++; giant[topOf[c]] = 1; } }

  // radius of each soma in world units
  const rad = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    let r = 1.2 + 4.0 * Math.pow(wgt[i], 1.7);
    if (type[i] === TYPE.passage) r *= 0.8;
    if (purk[i]) r = 5 + 5 * Math.pow(wgt[i], 2);
    if (giant[i]) r = 21 + 6 * wgt[i];
    rad[i] = r;
  }

  // ---------------------------------------------------------------- sub-nuclei (lobes) by work
  // A large nucleus opens into lobes: each gathers round a head (the work its passages come from, or
  // the hub its cells are bound to). Membership is read off the real edges, never invented.
  const grp = new Int32Array(N).fill(-1);
  const groups = [];                    // { c, head, cells, rg, lx, ly, lam }
  const clGroups = Array.from({ length: C }, () => []);
  for (let c = 0; c < C; c++) {
    const m = members[c], top = topOf[c];
    const nH = m.length >= 110 ? Math.max(2, Math.min(9, Math.round(m.length / 95) + 1)) : 0;
    const minD = Math.max(9, 0.022 * m.length);
    const heads = m.filter((i) => i !== top && intra[i] >= minD).sort((a, b) => intra[b] - intra[a] || a - b).slice(0, nH);
    const headIx = new Map(heads.map((h, k) => [h, k]));
    const asg = new Int32Array(m.length).fill(-1), pos = new Map(m.map((i, k) => [i, k]));
    if (heads.length >= 2) {
      for (let q = 0; q < m.length; q++) {
        const i = m[q];
        if (i === top) continue;
        if (headIx.has(i)) { asg[q] = headIx.get(i); continue; }
        let best = -1, bw = -1;
        for (let k = aOff[i]; k < aOff[i + 1]; k++) {
          const j = aNb[k]; if (!headIx.has(j)) continue;
          const w = (ek[aEd[k]] === KIND.contains ? 1000 : 0) + intra[j];
          if (w > bw) { bw = w; best = headIx.get(j); }
        }
        asg[q] = best;
      }
      for (let pass = 0; pass < 2; pass++) {             // the unbound follow the majority of their neighbours
        for (let q = 0; q < m.length; q++) {
          const i = m[q]; if (i === top || asg[q] >= 0) continue;
          const votes = new Float32Array(heads.length);
          let any = false;
          for (let k = aOff[i]; k < aOff[i + 1]; k++) { const p = pos.get(aNb[k]); if (p !== undefined && asg[p] >= 0) { votes[asg[p]]++; any = true; } }
          if (any) { let b = 0; for (let h = 1; h < heads.length; h++) if (votes[h] > votes[b]) b = h; asg[q] = b; }
        }
      }
    }
    const lists = Array.from({ length: Math.max(1, heads.length) + 1 }, () => []);
    for (let q = 0; q < m.length; q++) { const i = m[q]; if (i === top) continue; lists[asg[q] >= 0 ? asg[q] : lists.length - 1].push(i); }
    // a residual too small to be a lobe joins the largest
    const res = lists[lists.length - 1];
    if (heads.length >= 2 && res.length < 12) { let b = 0; for (let h = 1; h < heads.length; h++) if (lists[h].length > lists[b].length) b = h; lists[b].push(...res); res.length = 0; }
    const mk = (head, cells) => {
      const cnt = new Array(7).fill(0); for (const i of cells) if (i !== head) cnt[lam[i]]++;
      let r = head >= 0 ? rad[head] + 0.55 * S : 0.35 * S; const L = [];
      for (let l = 0; l < 7; l++) {
        if (!cnt[l]) { L.push(null); continue; }
        const ra = r, rb = Math.sqrt(ra * ra + cnt[l] * LAM_DENS[l] * S * S / Math.PI);
        L.push({ ra, rb }); r = rb + 0.3 * S;
      }
      const G = { c, head, cells, rg: r, lx: 0, ly: 0, lam: L, k: groups.length };
      groups.push(G); clGroups[c].push(G); for (const i of cells) grp[i] = G.k;
      return G;
    };
    if (heads.length >= 2) {
      heads.forEach((h, k) => mk(h, lists[k]));
      if (res.length) mk(-1, res);
    } else if (isBand[c]) {
      mk(-1, m.filter((i) => i !== top));
    } else {
      mk(top, m);                                         // a plain nucleus: its hub at the centre
    }
  }

  // ---------------------------------------------------------------- nucleus forms (local frame)
  // band: the great cell at the origin, lobes on one or two arcs above it, opening along φ (set later)
  // rosette: the hub at the origin, lobes in a ring; plain: one laminated disc
  const form = new Array(C);
  const GAP = 0.55 * S;
  for (let c = 0; c < C; c++) {
    const G = clGroups[c].slice().sort((a, b) => b.rg - a.rg || a.k - b.k);
    let area = 0; for (const g of G) area += Math.PI * g.rg * g.rg;
    if (isBand[c]) {
      const theta = 1.95;
      const need = (L) => L.reduce((s, g) => s + 2 * g.rg + GAP, 0) / theta;
      let rows = [G];
      const rMinGiant = rad[topOf[c]] + 6 * S;
      if (need(G) > 1.05 * Math.sqrt(area) && G.length > 3) {
        const a = [], b = []; G.forEach((g, k) => (k % 2 ? b : a).push(g));
        rows = [b, a];                                     // inner row (smaller), outer row
      }
      let rPrev = rMinGiant, maxPrev = 0;
      const placed = [];
      rows.forEach((row, ri) => {
        const mx = Math.max(...row.map((g) => g.rg));
        const R = Math.max(need(row), rPrev + (ri ? maxPrev + GAP * 2 : 0) + mx, rMinGiant + mx + 4 * S);
        // centre the largest lobes: order big, alternate sides
        const ord = []; row.forEach((g, k) => (k % 2 ? ord.push(g) : ord.unshift(g)));
        const span = ord.reduce((s, g) => s + 2 * g.rg + GAP, 0) / R;
        let a = -span / 2 + (ri ? 0.5 * GAP / R : 0);
        for (const g of ord) { const w = (2 * g.rg + GAP) / R; const ac = a + w / 2; g.ang = ac; g.R = R; a += w; placed.push(g); }
        rPrev = R; maxPrev = mx;
      });
      const rIn = Math.min(...placed.map((g) => g.R - g.rg)), rOut = Math.max(...placed.map((g) => g.R + g.rg));
      form[c] = { band: true, theta, phi: 0, rIn, rOut, area, groups: G };
    } else if (G.length >= 2) {
      const hub = topOf[c], r0 = rad[hub] + 2.5 * S;
      const circ = G.reduce((s, g) => s + 2 * g.rg + GAP, 0);
      const mx = Math.max(...G.map((g) => g.rg));
      const R = Math.max(circ / (2 * Math.PI), r0 + mx);
      const ord = []; G.forEach((g, k) => (k % 2 ? ord.push(g) : ord.unshift(g)));
      let a = 0;
      for (const g of ord) { const w = (2 * g.rg + GAP) / circ * 2 * Math.PI; g.ang = a + w / 2; g.R = R; a += w; }
      form[c] = { band: false, rosette: true, theta: 2 * Math.PI, phi: 0, rIn: 0, rOut: R + mx, area, groups: G };
    } else {
      G[0].ang = 0; G[0].R = 0;
      form[c] = { band: false, theta: 2 * Math.PI, phi: 0, rIn: 0, rOut: G[0].rg, area, groups: G };
    }
  }
  const layLobes = (c) => {           // lobe offsets in the cluster frame (bands open along φ)
    const f = form[c];
    for (const g of f.groups) { const a = (f.band ? f.phi : 0) + g.ang; g.lx = Math.cos(a) * g.R; g.ly = Math.sin(a) * g.R; }
  };

  // ---------------------------------------------------------------- place nuclei
  const W = new Float32Array(C * C);
  for (let e = 0; e < E; e++) { const a = cl[src[e]], b = cl[dst[e]]; if (a !== b) { W[a * C + b]++; W[b * C + a]++; } }
  let totA = 0; for (let c = 0; c < C; c++) totA += Math.PI * form[c].rOut * form[c].rOut;
  const K = Math.sqrt(totA / 0.36 / Math.PI);
  const ox = new Float64Array(C), oy = new Float64Array(C);         // cluster origin (great cell / hub)
  const bodies = new Array(C);
  for (let c = 0; c < C; c++) {
    const f = form[c], gc = g.clusters[c];
    const px = gc.x * K * 1.42, py = gc.y * K * 0.8;
    if (f.band) {
      const len = Math.hypot(px, py);
      f.phi = len < K * 0.18 ? Math.PI / 2 : Math.atan2(py, px);
      layLobes(c);
      const R = 0.5 * (f.rIn + f.rOut);
      ox[c] = px - Math.cos(f.phi) * R * 0.75; oy[c] = py - Math.sin(f.phi) * R * 0.75;
      bodies[c] = f.groups.map((gg) => [gg.lx, gg.ly, gg.rg + 0.4 * S]).concat([[0, 0, rad[topOf[c]] + 2 * S]]);
      for (const q of [0.3, 0.55, 0.8]) { const rr = f.rIn * q; for (const da of [-0.5, 0, 0.5]) bodies[c].push([Math.cos(f.phi + da * f.theta * q) * rr, Math.sin(f.phi + da * f.theta * q) * rr, rr * 0.42]); }
    } else {
      layLobes(c);
      ox[c] = px; oy[c] = py;
      bodies[c] = f.groups.length > 1 ? f.groups.map((gg) => [gg.lx, gg.ly, gg.rg + 0.4 * S]).concat([[0, 0, rad[topOf[c]] + 2 * S]]) : [[0, 0, f.rOut]];
    }
  }
  const mass = Float64Array.from(form, (f) => f.area);
  for (let it = 0; it < 500; it++) {
    const alpha = 1 - it / 500;
    for (let a = 0; a < C; a++) for (let b = a + 1; b < C; b++) {
      let px = 0, py = 0;
      for (const ca of bodies[a]) for (const cb of bodies[b]) {
        const ax = ox[a] + ca[0], ay = oy[a] + ca[1], bx = ox[b] + cb[0], by = oy[b] + cb[1];
        let dx = bx - ax, dy = by - ay; const d = Math.hypot(dx, dy) + 1e-6;
        const margin = 30 + 0.16 * Math.min(ca[2], cb[2]);
        const min = ca[2] + cb[2] + margin;
        if (d < min) { const f = (min - d) * 0.5; px += dx / d * f; py += dy / d * f; }
      }
      const w = W[a * C + b];
      if (w > 0) {
        const dx = ox[b] - ox[a], dy = oy[b] - oy[a], d = Math.hypot(dx, dy) + 1e-6;
        const f = -0.0009 * alpha * Math.min(w, 60) * d * 0.02;
        px += dx / d * f; py += dy / d * f;
      }
      const ma = mass[b] / (mass[a] + mass[b]), mb = 1 - ma;
      ox[a] -= px * ma; oy[a] -= py * ma; ox[b] += px * mb; oy[b] += py * mb;
    }
    for (let c = 0; c < C; c++) { ox[c] *= 1 - 0.0035 * alpha; oy[c] *= 1 - 0.0105 * alpha; }
  }

  // ---------------------------------------------------------------- place cells
  const x = new Float32Array(N), y = new Float32Array(N);
  const cx = new Float32Array(C), cy = new Float32Array(C);
  const gcx = (G) => ox[G.c] + G.lx, gcy = (G) => oy[G.c] + G.ly;
  const ang = new Float32Array(N);
  for (let i = 0; i < N; i++) ang[i] = 2 * Math.PI * rng();
  const place = () => {
    for (let c = 0; c < C; c++) { const tp = topOf[c]; if (grp[tp] < 0 || groups[grp[tp]].head !== tp) { x[tp] = ox[c]; y[tp] = oy[c]; } }
    for (const G of groups) {
      const X = gcx(G), Y = gcy(G);
      if (G.head >= 0) { x[G.head] = X; y[G.head] = Y; }
      const byL = Array.from({ length: 7 }, () => []);
      for (const i of G.cells) if (i !== G.head) byL[lam[i]].push(i);
      for (let l = 0; l < 7; l++) {
        const L = byL[l], Lm = G.lam[l]; if (!L.length) continue;
        L.sort((a, b) => ang[a] - ang[b] || a - b);
        const n = L.length;
        let sx = 0, sy = 0;
        for (let k = 0; k < n; k++) { const d = ang[L[k]] - 2 * Math.PI * (k + 0.5) / n; sx += Math.cos(d); sy += Math.sin(d); }
        const a0 = Math.atan2(sy, sx);
        for (let k = 0; k < n; k++) {
          const i = L[k], a = a0 + 2 * Math.PI * (k + 0.5) / n;
          const fr = ((k + 0.5) * GOLD + 0.137 * l) % 1;
          const r = Math.sqrt(Lm.ra * Lm.ra + (Lm.rb * Lm.rb - Lm.ra * Lm.ra) * fr);
          const j = 0.22 * S;
          x[i] = X + Math.cos(a) * r + (hash2(i, 1) - 0.5) * j;
          y[i] = Y + Math.sin(a) * r + (hash2(i, 2) - 0.5) * j;
        }
      }
    }
  };
  const centroids = () => {
    cx.fill(0); cy.fill(0); const n = new Float32Array(C);
    for (let i = 0; i < N; i++) { if (giant[i]) continue; cx[cl[i]] += x[i]; cy[cl[i]] += y[i]; n[cl[i]]++; }
    for (let c = 0; c < C; c++) { cx[c] /= Math.max(1, n[c]); cy[c] /= Math.max(1, n[c]); }
  };
  place(); centroids();
  for (let iter = 0; iter < 5; iter++) {
    const nang = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      const G = grp[i] >= 0 ? groups[grp[i]] : null;
      if (!G || G.head === i) continue;
      const X = gcx(G), Y = gcy(G);
      const own = Math.atan2(y[i] - Y, x[i] - X);
      let sx = Math.cos(own) * 0.8, sy = Math.sin(own) * 0.8;
      for (let k = aOff[i]; k < aOff[i + 1]; k++) {
        const j = aNb[k];
        let tx, ty, w;
        if (grp[j] === grp[i]) { if (j === G.head) continue; tx = x[j]; ty = y[j]; w = 1; }
        else if (cl[j] === cl[i]) { const H = grp[j] >= 0 ? groups[grp[j]] : null; tx = H ? gcx(H) : x[j]; ty = H ? gcy(H) : y[j]; w = 0.8; }
        else { tx = cx[cl[j]]; ty = cy[cl[j]]; w = 0.7; }
        const a = Math.atan2(ty - Y, tx - X);
        sx += Math.cos(a) * w; sy += Math.sin(a) * w;
      }
      nang[i] = Math.atan2(sy, sx);
    }
    for (let i = 0; i < N; i++) if (grp[i] >= 0 && groups[grp[i]].head !== i) ang[i] = nang[i];
    place(); centroids();
  }
  // centre the whole section on the origin
  let minx = Infinity, maxx = -Infinity, miny = Infinity, maxy = -Infinity;
  for (let i = 0; i < N; i++) { const r = rad[i]; if (x[i] - r < minx) minx = x[i] - r; if (x[i] + r > maxx) maxx = x[i] + r; if (y[i] - r < miny) miny = y[i] - r; if (y[i] + r > maxy) maxy = y[i] + r; }
  const mx = (minx + maxx) / 2, my = (miny + maxy) / 2;
  for (let i = 0; i < N; i++) { x[i] -= mx; y[i] -= my; }
  for (let c = 0; c < C; c++) { ox[c] -= mx; oy[c] -= my; cx[c] -= mx; cy[c] -= my; }
  const bounds = { minx: minx - mx, maxx: maxx - mx, miny: miny - my, maxy: maxy - my };
  const lobes = groups.map((G) => ({ c: G.c, head: G.head, n: G.cells.length, x: gcx(G), y: gcy(G), r: G.rg }));

  // outward orientation of each cell (apical dendrite toward the "pia")
  const orient = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const L = grp[i] >= 0 ? lobes[grp[i]] : null;
    if (giant[i]) { orient[i] = form[cl[i]].phi; continue; }     // the great cell: its flask neck points into its crown
    const X = L && L.head !== i ? L.x : ox[cl[i]], Y = L && L.head !== i ? L.y : oy[cl[i]];
    orient[i] = Math.atan2(y[i] - Y, x[i] - X) + (hash2(i, 9) - 0.5) * 0.5;
  }

  // nucleus boundary profile for ports: max radius from centroid per angular bin
  const NB = 96;
  const prof = new Float32Array(C * NB);
  for (let i = 0; i < N; i++) {
    const c = cl[i], dx = x[i] - cx[c], dy = y[i] - cy[c];
    const b = Math.floor(((Math.atan2(dy, dx) + Math.PI) / (2 * Math.PI)) * NB) % NB;
    const r = Math.hypot(dx, dy); if (r > prof[c * NB + b]) prof[c * NB + b] = r;
  }
  for (let c = 0; c < C; c++) {             // dilate + smooth so ports sit on the outer skin
    const p = prof.subarray(c * NB, c * NB + NB), q = new Float32Array(NB);
    for (let k = 0; k < NB; k++) { let m = 0; for (let d = -3; d <= 3; d++) m = Math.max(m, p[(k + d + NB) % NB]); q[k] = m; }
    for (let k = 0; k < NB; k++) p[k] = (q[(k + NB - 1) % NB] + q[k] * 2 + q[(k + 1) % NB]) / 4;
  }
  const port = (c, dx, dy) => {
    const a = Math.atan2(dy, dx), b = Math.floor(((a + Math.PI) / (2 * Math.PI)) * NB) % NB;
    const r = prof[c * NB + b] + 5;
    return [cx[c] + Math.cos(a) * r, cy[c] + Math.sin(a) * r, Math.cos(a), Math.sin(a)];
  };
  const tLayout = performance.now() - T0 - tGen;

  // ---------------------------------------------------------------- fibre control polylines
  // ctrl[e] = flat array [x, y, sp, x, y, sp, ...] from SOURCE to TARGET; sp = lateral spacing in a bundle
  const ctrl = new Array(E);
  const isTract = new Uint8Array(E);
  for (let e = 0; e < E; e++) if (cl[src[e]] !== cl[dst[e]] || ek[e] === KIND.bridges) isTract[e] = 1;

  // ---- arbours (intra-cluster)
  const anchorOf = (e) => { const a = src[e], b = dst[e]; return (deg[a] > deg[b] || (deg[a] === deg[b] && a < b)) ? a : b; };
  const eLobe = new Uint8Array(E);
  const isLobeB = (e) => { const a = src[e], b = dst[e]; if (grp[a] < 0 || grp[b] < 0 || grp[a] === grp[b]) return false; if (giant[a] || giant[b] || a === topOf[cl[a]] || b === topOf[cl[b]]) return false; return true; };
  const byAnchor = new Map();
  for (let e = 0; e < E; e++) {
    if (isTract[e] || isLobeB(e)) continue;
    const h = anchorOf(e);
    let L = byAnchor.get(h); if (!L) byAnchor.set(h, L = []); L.push(e);
  }
  const TRUNK = 0.5;                 // bundle width = TRUNK * sqrt(n)
  for (const [h, L] of byAnchor) {
    const hx = x[h], hy = y[h];
    const items = L.map((e) => {
      const o = src[e] === h ? dst[e] : src[e];
      return { e, o, x: x[o], y: y[o], a: Math.atan2(y[o] - hy, x[o] - hx), d: Math.hypot(x[o] - hx, y[o] - hy), pts: [] };
    });
    const direct = (it) => {};
    if (items.length <= 2) { for (const it of items) it.pts = []; }
    else {
      items.sort((p, q) => p.a - q.a);
      // rotate to start after the largest angular gap
      let gi = 0, gmax = -1;
      for (let k = 0; k < items.length; k++) {
        const a0 = items[k].a, a1 = k + 1 < items.length ? items[k + 1].a : items[0].a + 2 * Math.PI;
        if (a1 - a0 > gmax) { gmax = a1 - a0; gi = k + 1; }
      }
      const rot = items.slice(gi).concat(items.slice(0, gi));
      const n = rot.length, gi2 = giant[h], k = gi2 ? 1 : Math.max(2, Math.min(9, Math.round(0.75 * Math.sqrt(n))));
      // a dendrite: from P toward the centroid of the targets it still carries. Targets already close to
      // P leave here as short twigs; the rest go on together, bifurcating at the widest angular gap.
      // a lone remaining target is reached by a drawn twig with one bowed point, never a ruled line
      const twig = (Px, Py, it) => {
        const dx = it.x - Px, dy = it.y - Py, l = Math.hypot(dx, dy);
        if (l < 10) return;
        const b = (hash2(it.e, 91) - 0.5) * 0.36 * l, sp = it.pts.length ? it.pts[it.pts.length - 1] : 1;
        it.pts.push(Px + dx * 0.5 - dy / l * b, Py + dy * 0.5 + dx / l * b, sp);
      };
      const grow = (Px, Py, group0, depth) => {
        if (group0.length === 1) { twig(Px, Py, group0[0]); return; }
        if (group0.length < 2 || depth > (gi2 ? 18 : 10)) { for (const it of group0) twig(Px, Py, it); return; }
        let mx = 0, my = 0;
        for (const it of group0) { mx += it.x; my += it.y; }
        mx /= group0.length; my /= group0.length;
        const L0 = Math.hypot(mx - Px, my - Py);
        const near = Math.max(gi2 ? 9 : 5, L0 * (gi2 ? 0.22 : 0.3));
        const group = group0.filter((it) => Math.hypot(it.x - Px, it.y - Py) > near);
        const n = group.length; if (n < 2) { for (const it of group) twig(Px, Py, it); return; }
        mx = 0; my = 0; let dmin = Infinity;
        for (const it of group) { mx += it.x; my += it.y; const d = Math.hypot(it.x - Px, it.y - Py); if (d < dmin) dmin = d; }
        mx /= n; my /= n;
        let vx = mx - Px, vy = my - Py; const L = Math.hypot(vx, vy);
        if (L < 1e-3) return;
        vx /= L; vy /= L;
        const step = gi2 ? (depth === 0 ? Math.min(L * 0.55, dmin * 0.8) : Math.min(L * 0.36, dmin * 0.55))
                         : Math.min(L * (depth === 0 ? 0.4 : 0.46), dmin * (depth === 0 ? 0.5 : 0.62));
        if (step < 2.0) return;
        // a little lateral drift so branches curve like drawn dendrites, not ruled lines
        const bend = (hash2(depth * 131 + n, Math.round(Px * 7)) - 0.5) * 0.5 * step;
        const bx = Px + vx * step - vy * bend, by = Py + vy * step + vx * bend;
        for (const it of group) { const dx = it.x - bx, dy = it.y - by; it.s = Math.atan2(vx * dy - vy * dx, vx * dx + vy * dy); }
        group.sort((p, q) => p.s - q.s);
        const W = (gi2 ? 1.5 : TRUNK) * Math.sqrt(n), sp = W / n, px = -vy, py = vx;
        for (let q = 0; q < n; q++) {
          const off = (q - (n - 1) / 2) * sp;
          group[q].pts.push(bx + px * off, by + py * off, sp);
        }
        let si = Math.floor(n / 2), best = -1;
        const lo = Math.max(1, Math.floor(n * 0.25)), hi = Math.min(n - 1, Math.ceil(n * 0.75));
        for (let q = lo; q <= hi; q++) { const gp = group[q].s - group[q - 1].s; if (gp > best) { best = gp; si = q; } }
        grow(bx, by, group.slice(0, si), depth + 1);
        grow(bx, by, group.slice(si), depth + 1);
      };
      for (let q = 0; q < k; q++) {
        const chunk = rot.slice(Math.floor(q * n / k), Math.floor((q + 1) * n / k));
        grow(hx, hy, chunk, 0);
      }
    }
    for (const it of items) {
      const e = it.e;
      let pts;
      if (it.pts.length === 0) {
        // a single fibre: a gentle curve
        const dx = it.x - hx, dy = it.y - hy, l = Math.hypot(dx, dy) + 1e-6;
        const bend = (hash2(e, 77) - 0.5) * 0.3 * l;
        pts = [hx, hy, 50, (hx + it.x) / 2 - dy / l * bend, (hy + it.y) / 2 + dx / l * bend, 50, it.x, it.y, 50];
      } else {
        pts = [hx, hy, it.pts[2]].concat(it.pts, [it.x, it.y, 50]);
      }
      if (src[e] !== h) pts = reverse3(pts);
      ctrl[e] = pts;
    }
  }

  // ---- lobe fascicles: relations between two lobes of one nucleus travel together, one small bundle
  //      per pair of lobes whose width is the number of real relations between them
  {
    const pairs = new Map();
    for (let e = 0; e < E; e++) {
      if (isTract[e] || !isLobeB(e)) continue;
      eLobe[e] = 1;
      const A0 = grp[src[e]], B0 = grp[dst[e]], key = Math.min(A0, B0) * 65536 + Math.max(A0, B0);
      let L = pairs.get(key); if (!L) pairs.set(key, L = { a: Math.min(A0, B0), b: Math.max(A0, B0), list: [] }); L.list.push(e);
    }
    for (const P of pairs.values()) {
      const A1 = lobes[P.a], B1 = lobes[P.b];
      let dx = B1.x - A1.x, dy = B1.y - A1.y; const d = Math.hypot(dx, dy) + 1e-6; dx /= d; dy /= d;
      const px = -dy, py = dx;
      const pa = [A1.x + dx * A1.r * 0.92, A1.y + dy * A1.r * 0.92], pb = [B1.x - dx * B1.r * 0.92, B1.y - dy * B1.r * 0.92];
      // bow the bundle away from the nucleus origin, so it never runs through the hub
      const c = A1.c, mx0 = (pa[0] + pb[0]) / 2, my0 = (pa[1] + pb[1]) / 2;
      let ux = mx0 - ox[c], uy = my0 - oy[c]; const ul = Math.hypot(ux, uy) + 1e-6; ux /= ul; uy /= ul;
      const bow = 0.26 * Math.hypot(pb[0] - pa[0], pb[1] - pa[1]);
      const mid = [mx0 + ux * bow, my0 + uy * bow];
      const n = P.list.length, gap = Math.min(1.3, 1.9 / Math.sqrt(n));
      const lane = P.list.map((e) => { const ae = grp[src[e]] === P.a ? src[e] : dst[e]; const be = ae === src[e] ? dst[e] : src[e]; return { e, ae, be, k: (x[ae] - A1.x) * px + (y[ae] - A1.y) * py + 0.4 * ((x[be] - B1.x) * px + (y[be] - B1.y) * py) }; });
      lane.sort((p, q) => p.k - q.k);
      if (n < 10) for (const L of lane) eLobe[L.e] = 2;   // a thread, not a fascicle: stained like ordinary arbours
      lane.forEach((L, q) => {
        const off = (q - (n - 1) / 2) * gap;
        // the cell's axon bows into the fascicle's port rather than running to it as a ruled line
        const bend = (u, v, q1, q2, h) => { const dx = q1 - u, dy = q2 - v, l = Math.hypot(dx, dy) + 1e-6, b = (hash2(L.e, h) - 0.5) * 0.4 * l; return [u + dx * 0.5 - dy / l * b, v + dy * 0.5 + dx / l * b, gap]; };
        const qa = [pa[0] + px * off, pa[1] + py * off], qb = [pb[0] + px * off, pb[1] + py * off];
        let pts = [x[L.ae], y[L.ae], 50, ...bend(x[L.ae], y[L.ae], qa[0], qa[1], 5), pa[0] + px * off, pa[1] + py * off, gap, mid[0] + px * off, mid[1] + py * off, gap, pb[0] + px * off, pb[1] + py * off, gap, ...bend(qb[0], qb[1], x[L.be], y[L.be], 6), x[L.be], y[L.be], 50];
        if (src[L.e] !== L.ae) pts = reverse3(pts);
        ctrl[L.e] = pts;
      });
    }
  }

  // ---- white matter: a network of junctions in the gaps between Delaunay-adjacent nuclei, joined
  //      through a chiasm in each Delaunay triangle. Inter-nucleus fibres travel along it, so fibres
  //      bound for many places share fasciculi and split where their routes part.
  const pairW = new Float32Array(C * C);
  for (let e = 0; e < E; e++) { if (!isTract[e] || ek[e] === KIND.bridges) continue; const a = cl[src[e]], b = cl[dst[e]]; if (a !== b) { pairW[Math.min(a, b) * C + Math.max(a, b)]++; } }
  const wm = whiteMatter(C, cx, cy, (c, dx, dy) => port(c, dx, dy), pairW);
  const segFibres = new Map();          // segment key → [{ e, key }]
  const routes = new Array(E);
  for (let e = 0; e < E; e++) {
    if (!isTract[e] || ek[e] === KIND.bridges) continue;
    const a = cl[src[e]], b = cl[dst[e]];
    if (a === b) continue;
    const r = wm.route(a, b);          // [a, junction/chiasm ids…, b]; cluster nodes are ids 0..C-1
    routes[e] = r;
    for (let k = 0; k + 1 < r.length; k++) {
      const u = r[k], v = r[k + 1], key = u < v ? u * 4096 + v : v * 4096 + u;
      let L = segFibres.get(key); if (!L) segFibres.set(key, L = []);
      // sorting key: which side the fibre comes from and goes to, seen along the canonical direction
      const U = Math.min(u, v), V = Math.max(u, v), fwd = u === U;
      const P = (j) => j === -1 ? [x[src[e]], y[src[e]]] : j === -2 ? [x[dst[e]], y[dst[e]]] : [wm.x[j], wm.y[j]];
      const prev = k > 0 ? r[k - 1] : -1, next = k + 2 < r.length ? r[k + 2] : -2;
      const before = fwd ? prev : next, after = fwd ? next : prev;
      const ux = wm.x[V] - wm.x[U], uy = wm.y[V] - wm.y[U], ul = Math.hypot(ux, uy) + 1e-6;
      const side = (j, ax, ay) => { const [px, py] = P(j); const dx = px - ax, dy = py - ay, dl = Math.hypot(dx, dy) + 1e-6; return (ux * dy - uy * dx) / (ul * dl); };
      L.push({ e, k: side(before, wm.x[U], wm.y[U]) + side(after, wm.x[V], wm.y[V]) + hash2(a * 37 + b, 1) * 0.02 });
    }
  }
  const lane = new Map();               // segment key → Map(e → offset)
  const segGap = new Map();
  for (const [key, L] of segFibres) {
    L.sort((p, q) => p.k - q.k || p.e - q.e);
    const n = L.length, gap = Math.min(1.6, 2.1 / Math.sqrt(n));
    const m = new Map(); for (let q = 0; q < n; q++) m.set(L[q].e, (q - (n - 1) / 2) * gap);
    lane.set(key, m); segGap.set(key, gap);
  }
  const tractInfo = [];
  for (const [key, L] of segFibres) { const u = Math.floor(key / 4096), v = key % 4096; tractInfo.push({ u, v, n: L.length, ax: wm.x[u], ay: wm.y[u], bx: wm.x[v], by: wm.y[v] }); }
  // inside its nucleus a projecting axon first gathers at the rim of its own lobe, so fibres bound for
  // other nuclei leave each sub-nucleus as one small fascicle instead of crossing the nucleus as rays
  const gather = (i, tx, ty, h) => {
    const g0 = grp[i], out = [];
    if (g0 >= 0 && lobes[g0]) {
      const Lb = lobes[g0]; let dx = tx - Lb.x, dy = ty - Lb.y; const l = Math.hypot(dx, dy) + 1e-6;
      if (l > Lb.r * 1.3) {
        dx /= l; dy /= l; const o = (hash2(h, 17) - 0.5) * Math.min(6, Lb.r * 0.08);
        out.push(Lb.x + dx * Lb.r * 0.9 - dy * o, Lb.y + dy * Lb.r * 0.9 + dx * o, 1.2);
        // the run from the lobe to the nucleus port bows away from the nucleus origin, round the cells
        const rx = Lb.x + dx * Lb.r * 0.9, ry = Lb.y + dy * Lb.r * 0.9, mx = (rx + tx) / 2, my = (ry + ty) / 2;
        let ux = mx - ox[Lb.c], uy = my - oy[Lb.c]; const ul = Math.hypot(ux, uy) + 1e-6; ux /= ul; uy /= ul;
        const bw = 0.3 * Math.hypot(tx - rx, ty - ry);
        out.push(mx + ux * bw - dy * o * 0.6, my + uy * bw + dx * o * 0.6, 1.2);
        return out;
      }
    }
    const dx = tx - x[i], dy = ty - y[i], l = Math.hypot(dx, dy) + 1e-6, b = (hash2(h, 19) - 0.5) * 0.3 * l;
    if (l > 30) out.push(x[i] + dx * 0.5 - dy / l * b, y[i] + dy * 0.5 + dx / l * b, 1.2);
    return out;
  };
  for (let e = 0; e < E; e++) {
    const r = routes[e]; if (!r) continue;
    const a = cl[src[e]], b = cl[dst[e]];
    const W = [];                          // waypoints [x, y, sp]
    const offAt = (k) => {                 // lateral offset vector of this fibre on segment k (r[k] → r[k+1])
      const u = r[k], v = r[k + 1], U = Math.min(u, v), V = Math.max(u, v), sk = U * 4096 + V;
      const o = lane.get(sk).get(e), dx = wm.x[V] - wm.x[U], dy = wm.y[V] - wm.y[U], l = Math.hypot(dx, dy) + 1e-6;
      return [-dy / l * o, dx / l * o, segGap.get(sk)];
    };
    W.push(x[src[e]], y[src[e]], 50);
    // leave the nucleus through the port facing the first junction
    const [p0x, p0y, n0x, n0y] = port(a, wm.x[r[1]] - cx[a], wm.y[r[1]] - cy[a]);
    const o0 = offAt(0);
    const dIn = Math.min(Math.hypot(p0x - x[src[e]], p0y - y[src[e]]) * 0.45, 40);
    W.push(...gather(src[e], p0x - n0x * dIn, p0y - n0y * dIn, e * 2));
    W.push(p0x - n0x * dIn + o0[0] * 0.3, p0y - n0y * dIn + o0[1] * 0.3, o0[2] / 0.4);
    W.push(p0x + o0[0], p0y + o0[1], o0[2]);
    const m = r.length - 1;
    for (let k = 1; k < m; k++) {
      const oa = offAt(k - 1), ob = offAt(k);
      // a junction: the mean of the lanes either side; then the segment's middle in its own lane
      W.push(wm.x[r[k]] + (oa[0] + ob[0]) / 2, wm.y[r[k]] + (oa[1] + ob[1]) / 2, Math.max(oa[2], ob[2]));
      if (k + 1 < m) W.push((wm.x[r[k]] + wm.x[r[k + 1]]) / 2 + ob[0], (wm.y[r[k]] + wm.y[r[k + 1]]) / 2 + ob[1], ob[2]);
    }
    const [p1x, p1y, n1x, n1y] = port(b, wm.x[r[m - 1]] - cx[b], wm.y[r[m - 1]] - cy[b]);
    const o1 = offAt(m - 1);
    W.push(p1x + o1[0], p1y + o1[1], o1[2]);
    const dOut = Math.min(Math.hypot(p1x - x[dst[e]], p1y - y[dst[e]]) * 0.45, 40);
    W.push(p1x - n1x * dOut + o1[0] * 0.3, p1y - n1y * dOut + o1[1] * 0.3, o1[2] / 0.4);
    const gb = gather(dst[e], p1x - n1x * dOut, p1y - n1y * dOut, e * 2 + 1);
    for (let k = gb.length - 3; k >= 0; k -= 3) W.push(gb[k], gb[k + 1], gb[k + 2]);
    W.push(x[dst[e]], y[dst[e]], 50);
    ctrl[e] = W;
  }

  // ---- commissures (bridges): their own great arcs, grouped by pair of nuclei
  const pairGroups = new Map();
  for (let e = 0; e < E; e++) {
    if (!isTract[e] || ek[e] !== KIND.bridges) continue;
    let a = cl[src[e]], b = cl[dst[e]];
    const bridge = 1;
    if (a > b) [a, b] = [b, a];
    const key = (bridge * C + a) * C + b;
    let G = pairGroups.get(key); if (!G) pairGroups.set(key, G = { a, b, bridge, list: [] }); G.list.push(e);
  }
  const commissures = [];
  for (const G of pairGroups.values()) {
    const { a, b, bridge, list } = G;
    if (a === b) {                       // a bridge inside one cluster: route as a wide arc
      for (const e of list) {
        const s = src[e], d = dst[e], dx = x[d] - x[s], dy = y[d] - y[s], l = Math.hypot(dx, dy) + 1e-6;
        const bend = 0.35 * l * (hash2(e, 5) > 0.5 ? 1 : -1);
        ctrl[e] = [x[s], y[s], 50, (x[s] + x[d]) / 2 - dy / l * bend, (y[s] + y[d]) / 2 + dx / l * bend, 50, x[d], y[d], 50];
      }
      continue;
    }
    let dx = cx[b] - cx[a], dy = cy[b] - cy[a]; const D = Math.hypot(dx, dy) + 1e-6; dx /= D; dy /= D;
    const px = -dy, py = dx;
    const n = list.length;
    const gap = 2.4;
    // the a-end of each edge, projected on the perpendicular, decides its lane
    const lane = list.map((e) => { const ae = cl[src[e]] === a ? src[e] : dst[e]; const be = ae === src[e] ? dst[e] : src[e]; return { e, ae, be, k: (x[ae] - cx[a]) * px + (y[ae] - cy[a]) * py + 0.3 * ((x[be] - cx[b]) * px + (y[be] - cy[b]) * py) }; });
    lane.sort((p, q) => p.k - q.k);
    const [pax, pay, nax, nay] = port(a, dx, dy);
    const [pbx, pby, nbx, nby] = port(b, -dx, -dy);
    const L = Math.hypot(pbx - pax, pby - pay);
    // bend the whole tract a little (deterministic sign), more for bridges: great arching commissures
    const mxp = (pax + pbx) / 2, myp = (pay + pby) / 2, bendSign = (mxp * px + myp * py) >= 0 ? 1 : -1;   // arch away from the centre of the section
    const bend = (bridge ? 0.3 : 0.08) * L * bendSign;
    let tax = nax + dx, tay = nay + dy; let tl = Math.hypot(tax, tay) + 1e-6; tax /= tl; tay /= tl;
    let tbx = nbx - dx, tby = nby - dy; tl = Math.hypot(tbx, tby) + 1e-6; tbx /= tl; tby /= tl;
    const c1x = pax + tax * L * 0.33 + px * bend, c1y = pay + tay * L * 0.33 + py * bend;
    const c2x = pbx + tbx * L * 0.33 + px * bend, c2y = pby + tby * L * 0.33 + py * bend;
    commissures.push({ a, b, bridge, n, ax: pax, ay: pay, bx: pbx, by: pby, mx: 0.125 * pax + 0.375 * c1x + 0.375 * c2x + 0.125 * pbx, my: 0.125 * pay + 0.375 * c1y + 0.375 * c2y + 0.125 * pby });
    for (let q = 0; q < n; q++) {
      const { e, ae, be } = lane[q];
      const off = (q - (n - 1) / 2) * gap, ofx = px * off, ofy = py * off;
      const P = [];
      // node a → port a (quadratic, entering the port along the outward normal)
      const qa = Math.min(Math.hypot(pax - x[ae], pay - y[ae]) * 0.5, 50);
      const qax = pax + ofx - nax * qa, qay = pay + ofy - nay * qa;
      const steps = 8;
      for (let s = 0; s < steps; s++) { const u = s / steps, iu = 1 - u; P.push(iu * iu * x[ae] + 2 * iu * u * qax + u * u * (pax + ofx), iu * iu * y[ae] + 2 * iu * u * qay + u * u * (pay + ofy), gap / Math.max(u * u, 0.02)); }
      const ts = 18;
      for (let s = 0; s < ts; s++) {
        const u = s / ts, iu = 1 - u;
        const X = iu * iu * iu * (pax + ofx) + 3 * iu * iu * u * (c1x + ofx) + 3 * iu * u * u * (c2x + ofx) + u * u * u * (pbx + ofx);
        const Y = iu * iu * iu * (pay + ofy) + 3 * iu * iu * u * (c1y + ofy) + 3 * iu * u * u * (c2y + ofy) + u * u * u * (pby + ofy);
        P.push(X, Y, gap);
      }
      const qb = Math.min(Math.hypot(pbx - x[be], pby - y[be]) * 0.5, 50);
      const qbx = pbx + ofx - nbx * qb, qby = pby + ofy - nby * qb;
      for (let s = 0; s <= steps; s++) { const u = s / steps, iu = 1 - u; P.push(iu * iu * (pbx + ofx) + 2 * iu * u * qbx + u * u * x[be], iu * iu * (pby + ofy) + 2 * iu * u * qby + u * u * y[be], gap / Math.max(iu * iu, 0.02)); }
      ctrl[e] = src[e] === ae ? P : reverse3(P);
      ctrl[e].dense = true;
    }
  }
  const tCtrl = performance.now() - T0 - tGen - tLayout;

  // ---------------------------------------------------------------- dense, resampled, wiggled fibres
  const KHW = [0.46, 0.55, 0.30, 0.34, 0.30, 0.34, 0.34, 0.32, 0.40];     // half-width by kind (world)
  let cap = E * 20 * 4, samp = new Float32Array(cap), ns = 0;
  const eOff = new Uint32Array(E), eCnt = new Uint16Array(E), eStep = new Float32Array(E), eLen = new Float32Array(E);
  const endX = new Float32Array(E), endY = new Float32Array(E), endDX = new Float32Array(E), endDY = new Float32Array(E);
  const tmp = [];
  for (let e = 0; e < E; e++) {
    let P = ctrl[e];
    // 1. densify (Catmull-Rom through control points) unless already dense
    let D;
    if (P.dense) D = chaikin(P);
    else D = catmull(P, 2.0);
    // 2. trim: start by a fraction of the source soma, end by the target soma + bouton
    D = trim(D, rad[src[e]] * 0.55, rad[dst[e]] * 1.08 + 0.6);
    // 3. arc length + uniform resample
    const len = polyLen(D);
    const step0 = isTract[e] ? 7.0 : 3.0;
    let cnt = Math.max(3, Math.min(160, Math.round(len / step0) + 1));
    const step = len / (cnt - 1);
    resample(D, cnt, step, tmp);
    // 4. wiggle along the normal: a world-space noise field, so fibres sharing a trunk wiggle together
    const amp = isTract[e] ? 1.5 : 0.55, fq = isTract[e] ? 0.018 : 0.06;
    if (ns + cnt * 4 > cap) { cap = Math.max(cap * 2, ns + cnt * 4); const nb = new Float32Array(cap); nb.set(samp.subarray(0, ns)); samp = nb; }
    eOff[e] = ns / 4; eCnt[e] = cnt; eStep[e] = step; eLen[e] = len;
    const hw0 = KHW[ek[e]];
    for (let k = 0; k < cnt; k++) {
      const X = tmp[k * 3], Y = tmp[k * 3 + 1], sp = tmp[k * 3 + 2];
      const kp = Math.max(0, k - 1), kn = Math.min(cnt - 1, k + 1);
      let tx = tmp[kn * 3] - tmp[kp * 3], ty = tmp[kn * 3 + 1] - tmp[kp * 3 + 1]; const tl = Math.hypot(tx, ty) + 1e-9; tx /= tl; ty /= tl;
      const s = k * step, taper = Math.min(1, s / 6, (len - s) / 6);
      const wv = amp * vnoise(X * fq + 3.7, Y * fq - 1.3) * Math.max(0, taper);
      const u = s / Math.max(len, 1e-6);
      const spS = sp <= 1e-6 ? 50 : Math.min(50, sp);          // lane spacing; 50 = a fibre on its own
      samp[ns++] = X - ty * wv; samp[ns++] = Y + tx * wv; samp[ns++] = spS; samp[ns++] = e;
    }
    const lk = cnt - 1;
    endX[e] = tmp[lk * 3]; endY[e] = tmp[lk * 3 + 1];
    let ddx = tmp[lk * 3] - tmp[(lk - 1) * 3], ddy = tmp[lk * 3 + 1] - tmp[(lk - 1) * 3 + 1]; const dl = Math.hypot(ddx, ddy) + 1e-9;
    endDX[e] = ddx / dl; endDY[e] = ddy / dl;
  }
  const S_COUNT = ns / 4;
  const tPaths = performance.now() - T0 - tGen - tLayout - tCtrl;

  // ---------------------------------------------------------------- growth schedule
  // Dijkstra inside each cluster from its first hub along intra-cluster fibres (time = length / speed)
  const SPEED = 125;                                       // world units per second
  const nodeT = new Float32Array(N).fill(Infinity);
  const heap = new MinHeap();
  // per-node list of intra edges
  for (let c = 0; c < C; c++) {
    const hub = members[c].reduce((p, q) => (deg[q] > deg[p] ? q : p), members[c][0]);
    nodeT[hub] = 0; heap.push(0, hub);
  }
  while (heap.size) {
    const [tt, i] = heap.pop(); if (tt > nodeT[i]) continue;
    for (let k = aOff[i]; k < aOff[i + 1]; k++) {
      const j = aNb[k], e = t.adjEdges[k]; if (cl[j] !== cl[i] || isTract[e]) continue;
      const nt = tt + eLen[e] / SPEED + 0.05;
      if (nt < nodeT[j]) { nodeT[j] = nt; heap.push(nt, j); }
    }
  }
  const clMaxT = new Float32Array(C);
  for (let i = 0; i < N; i++) { if (!isFinite(nodeT[i])) nodeT[i] = 0.4 + hash2(i, 41) * 1.6; if (nodeT[i] > clMaxT[cl[i]]) clMaxT[cl[i]] = nodeT[i]; }
  // compress very long schedules so every nucleus finishes in reasonable time
  for (let i = 0; i < N; i++) { const m = clMaxT[cl[i]]; if (m > 2.6) nodeT[i] *= 2.6 / m; }
  const eDelay = new Float32Array(E), eDur = new Float32Array(E);
  for (let e = 0; e < E; e++) {
    eDelay[e] = nodeT[src[e]] + (isTract[e] ? 0.7 : 0) + hash2(e, 3) * 0.08;
    eDur[e] = Math.max(0.15, Math.min(eLen[e] / SPEED, isTract[e] ? 2.4 : 1.4));
  }
  // clusters begin in order of distance from the focal (largest) nucleus
  const focal = bySize[0];
  const clStart = new Float32Array(C);
  for (let c = 0; c < C; c++) clStart[c] = Math.hypot(cx[c] - cx[focal], cy[c] - cy[focal]) / 900;
  let growEnd = 0;
  for (let e = 0; e < E; e++) growEnd = Math.max(growEnd, clStart[cl[src[e]]] + eDelay[e] + eDur[e]);

  // real records versus generated cells, and the Golgi stain: each arbour belongs to its anchor cell;
  // at middle magnification only a declared fraction of anchors is impregnated (great cells, the chief
  // cell of each nucleus and tracts always), the rest stay as tone. eRank < fraction means stained.
  const isReal = new Uint8Array(N);
  for (let i = 0; i < N; i++) isReal[i] = g.nodes[i].ref ? 1 : 0;
  const eGiant = new Uint8Array(E), eRank = new Float32Array(E), eAnchor = new Int32Array(E);
  for (let e = 0; e < E; e++) {
    const h = anchorOf(e); eAnchor[e] = h;
    eGiant[e] = !isTract[e] && giant[h] ? 1 : 0;
    eRank[e] = isTract[e] || eLobe[e] === 1 || giant[h] || h === topOf[cl[h]] ? 0 : hash2(h, 4242);
  }

  const tAll = performance.now() - T0;
  return {
    isReal, giant, grp, lobes, eGiant, eRank, eAnchor, topOf, eLobe,
    g, t, N, E, C, S, x, y, rad, orient, isHub, purk, lam, cl, deg, type, prov, wgt, src, dst, ek,
    ox, oy, cx, cy, form, bounds, tractInfo, commissures, clW: W, wm, isTract,
    samples: samp.subarray(0, ns), S_COUNT, eOff, eCnt, eStep, eLen, endX, endY, endDX, endDY,
    nodeT, eDelay, eDur, clStart, SPEED, growEnd, bySize,
    timings: { gen: tGen, layout: tLayout, ctrl: tCtrl, paths: tPaths, total: tAll },
  };
}

// ---------------------------------------------------------------- polyline helpers
function reverse3(P) { const o = new Array(P.length); const n = P.length / 3; for (let k = 0; k < n; k++) { o[k * 3] = P[(n - 1 - k) * 3]; o[k * 3 + 1] = P[(n - 1 - k) * 3 + 1]; o[k * 3 + 2] = P[(n - 1 - k) * 3 + 2]; } return o; }
function catmull(P, step) {
  const n = P.length / 3, out = [];
  if (n === 2) { out.push(...P); return out; }
  for (let i = 0; i < n - 1; i++) {
    const i0 = Math.max(0, i - 1), i2 = i + 1, i3 = Math.min(n - 1, i + 2);
    const x0 = P[i0 * 3], y0 = P[i0 * 3 + 1], x1 = P[i * 3], y1 = P[i * 3 + 1], x2 = P[i2 * 3], y2 = P[i2 * 3 + 1], x3 = P[i3 * 3], y3 = P[i3 * 3 + 1];
    const s1 = P[i * 3 + 2], s2 = P[i2 * 3 + 2];
    const segL = Math.hypot(x2 - x1, y2 - y1), m = Math.max(1, Math.ceil(segL / step));
    for (let k = 0; k < m; k++) {
      const u = k / m, u2 = u * u, u3 = u2 * u;
      const X = 0.5 * (2 * x1 + (-x0 + x2) * u + (2 * x0 - 5 * x1 + 4 * x2 - x3) * u2 + (-x0 + 3 * x1 - 3 * x2 + x3) * u3);
      const Y = 0.5 * (2 * y1 + (-y0 + y2) * u + (2 * y0 - 5 * y1 + 4 * y2 - y3) * u2 + (-y0 + 3 * y1 - 3 * y2 + y3) * u3);
      out.push(X, Y, s1 + (s2 - s1) * u);
    }
  }
  out.push(P[(n - 1) * 3], P[(n - 1) * 3 + 1], P[(n - 1) * 3 + 2]);
  return out;
}
function chaikin(P) {
  const n = P.length / 3; if (n < 3) return P.slice();
  const out = [P[0], P[1], P[2]];
  for (let i = 0; i < n - 1; i++) {
    const a = i * 3, b = (i + 1) * 3;
    out.push(0.75 * P[a] + 0.25 * P[b], 0.75 * P[a + 1] + 0.25 * P[b + 1], 0.75 * P[a + 2] + 0.25 * P[b + 2]);
    out.push(0.25 * P[a] + 0.75 * P[b], 0.25 * P[a + 1] + 0.75 * P[b + 1], 0.25 * P[a + 2] + 0.75 * P[b + 2]);
  }
  out.push(P[(n - 1) * 3], P[(n - 1) * 3 + 1], P[(n - 1) * 3 + 2]);
  return out;
}
function polyLen(P) { let L = 0; for (let k = 3; k < P.length; k += 3) L += Math.hypot(P[k] - P[k - 3], P[k + 1] - P[k - 2]); return L; }
function trim(P, a, b) {
  const L = polyLen(P);
  if (L < (a + b) * 1.25 + 0.5) { const f = L / Math.max(1e-6, (a + b) * 1.25 + 0.5); a *= f * 0.8; b *= f * 0.8; }
  return cut(cut(P, a, false), b, true);
}
function cut(P, d, fromEnd) {
  if (d <= 0) return P;
  const n = P.length / 3;
  if (fromEnd) { const R = reverse3(P); return reverse3(cut(R, d, false)); }
  let acc = 0;
  for (let k = 1; k < n; k++) {
    const l = Math.hypot(P[k * 3] - P[k * 3 - 3], P[k * 3 + 1] - P[k * 3 - 2]);
    if (acc + l >= d) {
      const u = (d - acc) / Math.max(l, 1e-9);
      const out = [P[k * 3 - 3] + (P[k * 3] - P[k * 3 - 3]) * u, P[k * 3 - 2] + (P[k * 3 + 1] - P[k * 3 - 2]) * u, P[k * 3 - 1] + (P[k * 3 + 2] - P[k * 3 - 1]) * u];
      for (let j = k; j < n; j++) out.push(P[j * 3], P[j * 3 + 1], P[j * 3 + 2]);
      return out;
    }
    acc += l;
  }
  return P.slice(-6);
}
function resample(P, cnt, step, out) {
  out.length = cnt * 3;
  const n = P.length / 3;
  let k = 1, acc = 0, segL = Math.hypot(P[3] - P[0], P[4] - P[1]);
  out[0] = P[0]; out[1] = P[1]; out[2] = P[2];
  for (let q = 1; q < cnt; q++) {
    const target = q * step;
    while (k < n - 1 && acc + segL < target) { acc += segL; k++; segL = Math.hypot(P[k * 3] - P[k * 3 - 3], P[k * 3 + 1] - P[k * 3 - 2]); }
    const u = Math.min(1, Math.max(0, (target - acc) / Math.max(segL, 1e-9)));
    out[q * 3] = P[k * 3 - 3] + (P[k * 3] - P[k * 3 - 3]) * u;
    out[q * 3 + 1] = P[k * 3 - 2] + (P[k * 3 + 1] - P[k * 3 - 2]) * u;
    out[q * 3 + 2] = P[k * 3 - 1] + (P[k * 3 + 2] - P[k * 3 - 1]) * u;
  }
}
class MinHeap {
  constructor() { this.k = []; this.v = []; }
  get size() { return this.k.length; }
  push(key, val) { const k = this.k, v = this.v; let i = k.length; k.push(key); v.push(val); while (i > 0) { const p = (i - 1) >> 1; if (k[p] <= k[i]) break; [k[p], k[i]] = [k[i], k[p]]; [v[p], v[i]] = [v[i], v[p]]; i = p; } }
  pop() {
    const k = this.k, v = this.v, top = [k[0], v[0]], lk = k.pop(), lv = v.pop();
    if (k.length) { k[0] = lk; v[0] = lv; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < k.length && k[l] < k[m]) m = l; if (r < k.length && k[r] < k[m]) m = r; if (m === i) break; [k[m], k[i]] = [k[i], k[m]]; [v[m], v[i]] = [v[i], v[m]]; i = m; } }
    return top;
  }
}

// ---------------------------------------------------------------- white matter network
// nodes 0..C-1: nuclei (at their centroids); then one junction per Delaunay edge, in the gap between
// the two nuclei; then one chiasm per Delaunay triangle. Fibres may not pass through a nucleus node.
// Routing is self-reinforcing: a few rounds in which a well-travelled channel becomes cheaper, so
// fibres consolidate into a few great fasciculi instead of a uniform honeycomb.
function whiteMatter(C, cx, cy, port, pairW) {
  const tris = [];
  for (let a = 0; a < C; a++) for (let b = a + 1; b < C; b++) for (let c = b + 1; c < C; c++) {
    const ax = cx[a], ay = cy[a], bx = cx[b], by = cy[b], qx = cx[c], qy = cy[c];
    const d = 2 * (ax * (by - qy) + bx * (qy - ay) + qx * (ay - by));
    if (Math.abs(d) < 1e-9) continue;
    const ux = ((ax * ax + ay * ay) * (by - qy) + (bx * bx + by * by) * (qy - ay) + (qx * qx + qy * qy) * (ay - by)) / d;
    const uy = ((ax * ax + ay * ay) * (qx - bx) + (bx * bx + by * by) * (ax - qx) + (qx * qx + qy * qy) * (bx - ax)) / d;
    const r2 = (ax - ux) ** 2 + (ay - uy) ** 2;
    let ok = true;
    for (let k = 0; k < C && ok; k++) if (k !== a && k !== b && k !== c && (cx[k] - ux) ** 2 + (cy[k] - uy) ** 2 < r2 - 1e-6) ok = false;
    if (ok) tris.push([a, b, c]);
  }
  const X = Array.from(cx), Y = Array.from(cy);
  const adj = Array.from({ length: C }, () => []);
  const eLen = [], ePen = [];
  const link = (i, j, pen = 1) => { const id = eLen.length; eLen.push(Math.hypot(X[i] - X[j], Y[i] - Y[j])); ePen.push(pen); adj[i].push([j, id]); adj[j].push([i, id]); };
  const junction = new Map();
  const J = (a, b) => {
    const key = a < b ? a * 64 + b : b * 64 + a;
    if (junction.has(key)) return junction.get(key);
    const dx = cx[b] - cx[a], dy = cy[b] - cy[a];
    const pa = port(a, dx, dy), pb = port(b, -dx, -dy);
    const gap = Math.hypot(pb[0] - pa[0], pb[1] - pa[1]);
    const id = X.length; X.push((pa[0] + pb[0]) / 2); Y.push((pa[1] + pb[1]) / 2); adj.push([]);
    junction.set(key, id);
    const pen = gap > 150 ? 1 + (gap - 150) / 60 : 1;      // long gaps (the hull) are expensive
    link(a, id, pen); link(b, id, pen);
    return id;
  };
  for (const [a, b, c] of tris) {
    const j1 = J(a, b), j2 = J(b, c), j3 = J(a, c);
    const id = X.length; X.push((X[j1] + X[j2] + X[j3]) / 3); Y.push((Y[j1] + Y[j2] + Y[j3]) / 3); adj.push([]);
    link(id, j1, ePen[adj[j1][0][1]]); link(id, j2, ePen[adj[j2][0][1]]); link(id, j3, ePen[adj[j3][0][1]]);
  }
  const n = X.length;
  let traffic = new Float64Array(eLen.length);
  const cost = (id) => eLen[id] * ePen[id] / (1 + 0.55 * Math.sqrt(traffic[id])) + 6;
  function dijkstra(a, b) {
    const dist = new Float64Array(n).fill(Infinity), prev = new Int32Array(n).fill(-1), pe = new Int32Array(n).fill(-1), done = new Uint8Array(n);
    dist[a] = 0;
    for (;;) {
      let u = -1, best = Infinity;
      for (let i = 0; i < n; i++) if (!done[i] && dist[i] < best) { best = dist[i]; u = i; }
      if (u < 0 || u === b) break;
      done[u] = 1;
      if (u < C && u !== a) continue;                   // never travel through another nucleus
      for (const [v, id] of adj[u]) { const nd = dist[u] + cost(id); if (nd < dist[v]) { dist[v] = nd; prev[v] = u; pe[v] = id; } }
    }
    const r = [], es = []; for (let v = b; v >= 0; v = prev[v]) { r.push(v); if (pe[v] >= 0) es.push(pe[v]); }
    r.reverse();
    return r[0] === a ? { r, es } : null;
  }
  const pairs = [];
  for (let a = 0; a < C; a++) for (let b = a + 1; b < C; b++) if (pairW[a * C + b] > 0) pairs.push([a, b, pairW[a * C + b]]);
  pairs.sort((p, q) => q[2] - p[2]);
  let routes = new Map();
  for (let it = 0; it < 5; it++) {
    const nt = new Float64Array(eLen.length);
    routes = new Map();
    for (const [a, b, w] of pairs) {
      const R = dijkstra(a, b); if (!R) continue;
      routes.set(a * 64 + b, R.r);
      for (const id of R.es) nt[id] += w;
    }
    // blend, so the consolidation is gradual (no oscillation)
    for (let i = 0; i < nt.length; i++) traffic[i] = it === 0 ? nt[i] : traffic[i] * 0.4 + nt[i] * 0.6;
  }
  function route(a, b) {
    const f = routes.get(Math.min(a, b) * 64 + Math.max(a, b));
    let r = f ? f.slice() : [Math.min(a, b), J(a, b), Math.max(a, b)];
    if (r[0] !== a) r.reverse();
    return r;
  }
  return { x: X, y: Y, route, tris, traffic, eLen };
}
