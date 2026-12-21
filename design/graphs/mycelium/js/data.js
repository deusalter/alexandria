// data.js — the plate: layout, colonies, junctions, the pruned transport network, routes, agents.
// Everything is deterministic for a given { n, seed }.

export const TYPES = ['work', 'author', 'passage', 'note', 'memory', 'scene', 'character', 'motif', 'hypothesis', 'discovery'];
export const KINDS = ['contains', 'wrote', 'annotates', 'echoes', 'cites', 'recalls', 'drafts', 'inferred', 'bridges'];
export const PROVS = ['book', 'human', 'claude', 'codex', 'antigravity'];
export const SEG_S = 12;                 // samples per segment curve
// segment classes
export const SEG_STALK = 0, SEG_LINK = 1, SEG_CORD = 2, SEG_DIRECT = 3, SEG_BRIDGE = 4;

export function mulberry32(a) {
  return function () { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}
const hash = (i) => { let x = (i * 2654435761) >>> 0; x ^= x >>> 15; x = Math.imul(x, 2246822519) >>> 0; x ^= x >>> 13; return (x >>> 0) / 4294967296; };

export function buildWorld(A, { n = 5000, seed = 1, agentsBudget } = {}) {
  const t0 = performance.now();
  const g = A.makeGraph({ nodes: n, seed });
  const T = A.graphToTyped(g);
  const N = g.nodes.length, E = g.edges.length, C = g.clusters.length;
  const rnd = mulberry32(seed * 7919 + 17);
  const src = new Uint32Array(E), dst = new Uint32Array(E);
  for (let e = 0; e < E; e++) { src[e] = T.edges[e * 2]; dst[e] = T.edges[e * 2 + 1]; }
  const comm = T.nodeCluster, type = T.nodeType, nprov = T.nodeProvenance, nweight = T.nodeWeight, deg = T.nodeDegree;
  const ekind = T.edgeKind, eprov = T.edgeProvenance, ew = T.edgeWeight, econf = T.edgeConfidence;
  const K_INF = KINDS.indexOf('inferred'), K_BR = KINDS.indexOf('bridges');

  // ---------- 1. layout: seed layout, colonies pushed apart, local relaxation ----------
  const S = 1000;
  const x = new Float32Array(N), y = new Float32Array(N);
  const ccx = new Float32Array(C), ccy = new Float32Array(C), cr = new Float32Array(C), csize = new Uint32Array(C);
  for (let c = 0; c < C; c++) { csize[c] = g.clusters[c].size; }
  // centroid of members (seed layout) as the colony centre
  const sx0 = new Float64Array(C), sy0 = new Float64Array(C), cnt = new Uint32Array(C);
  for (let i = 0; i < N; i++) { sx0[comm[i]] += g.nodes[i].x; sy0[comm[i]] += g.nodes[i].y; cnt[comm[i]]++; }
  const SPREAD = 1.08;  // voids of dark agar between colonies
  const GROW = 1.32;    // colonies open up internally (lacunae between food clumps)
  for (let c = 0; c < C; c++) { ccx[c] = (sx0[c] / Math.max(1, cnt[c])) * S * SPREAD; ccy[c] = (sy0[c] / Math.max(1, cnt[c])) * S * SPREAD; }
  for (let i = 0; i < N; i++) {
    const c = comm[i];
    x[i] = ccx[c] + (g.nodes[i].x * S - (sx0[c] / cnt[c]) * S) * GROW;
    y[i] = ccy[c] + (g.nodes[i].y * S - (sy0[c] / cnt[c]) * S) * GROW;
  }
  // colonies are organised as the organism would find them: a central food source (the colony's hub),
  // satellite clumps around real sub-hubs, and each body placed beside the most specific sub-hub it is
  // related to. Placement never creates a vein; it only decides where the real ones will run.
  {
    const intraDeg = new Uint32Array(N);
    for (let e = 0; e < E; e++) { const kd = ekind[e]; if (kd === K_INF || kd === K_BR) continue; const a = src[e], b = dst[e]; if (comm[a] !== comm[b]) continue; intraDeg[a]++; intraDeg[b]++; }
    const nb = Array.from({ length: N }, () => []);
    for (let e = 0; e < E; e++) { const kd = ekind[e]; if (kd === K_INF || kd === K_BR) continue; const a = src[e], b = dst[e]; if (comm[a] !== comm[b]) continue; nb[a].push(b); nb[b].push(a); }
    const mem = Array.from({ length: C }, () => []); for (let i = 0; i < N; i++) mem[comm[i]].push(i);
    const role = new Int8Array(N); // 2 centre, 1 sub-hub, 0 body
    const parent = new Int32Array(N).fill(-1);
    const SP = 5.6;
    for (let c = 0; c < C; c++) {
      const m = mem[c]; if (!m.length) continue;
      const R = Math.max(30, SP * Math.sqrt(m.length) * 1.5);
      const byDeg = m.slice().sort((a, b) => intraDeg[b] - intraDeg[a]);
      const nCentre = m.length > 300 ? 2 : 1;
      const K = Math.max(0, Math.min(46, Math.round(m.length / 18)));
      const centre = byDeg.slice(0, nCentre), subs = byDeg.slice(nCentre, nCentre + K).filter((i) => intraDeg[i] >= 3);
      for (const i of centre) role[i] = 2; for (const i of subs) role[i] = 1;
      // centre hubs side by side at the colony centre
      centre.forEach((i, k) => { const a = k * Math.PI + 0.7; x[i] = ccx[c] + (nCentre > 1 ? Math.cos(a) * 9 : 0); y[i] = ccy[c] + (nCentre > 1 ? Math.sin(a) * 9 : 0); });
      // sub-hubs keep their seed direction from the centre; radius by rank (sunflower spacing)
      const sx = sx0[c] / cnt[c], sy = sy0[c] / cnt[c];
      const ang = subs.map((i) => Math.atan2(g.nodes[i].y - sy, g.nodes[i].x - sx));
      const ordA = subs.map((_, k) => k).sort((p, q) => ang[p] - ang[q]);
      ordA.forEach((k, r) => { const i = subs[k]; const a = (r / subs.length) * Math.PI * 2 + ang[ordA[0]];
        const rr = R * (0.42 + 0.5 * ((r * 0.618034) % 1)); x[i] = ccx[c] + Math.cos(a) * rr; y[i] = ccy[c] + Math.sin(a) * rr; });
      // every other body: beside the most specific related sub-hub (lowest degree), else the centre, else its strongest neighbour's clump
      const pick = (i) => { let best = -1, bs = -Infinity; for (const j of nb[i]) { if (role[j] === 0) continue; const s = (role[j] === 1 ? 1000 : 0) - intraDeg[j]; if (s > bs) { bs = s; best = j; } } return best; };
      for (const i of m) if (role[i] === 0) parent[i] = pick(i);
      for (let pass = 0; pass < 2; pass++) for (const i of m) if (role[i] === 0 && parent[i] < 0) { for (const j of nb[i]) if (role[j] === 0 && parent[j] >= 0) { parent[i] = parent[j]; break; } }
      for (const i of m) if (role[i] === 0 && parent[i] < 0) { // unrelated inside the colony: nearest clump by seed position
        let best = centre[0], bd = Infinity; for (const j of subs.concat(centre)) { const d = (g.nodes[i].x - g.nodes[j].x) ** 2 + (g.nodes[i].y - g.nodes[j].y) ** 2; if (d < bd) { bd = d; best = j; } } parent[i] = best; }
      // children in a sunflower disc around their parent; the centre's children form the inner ring
      const kids = new Map(); for (const i of m) if (role[i] === 0) { const p = parent[i]; if (!kids.has(p)) kids.set(p, []); kids.get(p).push(i); }
      for (const [p, list] of kids) {
        const inner = role[p] === 2 ? 14 : 5.5; const outward = Math.atan2(y[p] - ccy[c], x[p] - ccx[c]);
        list.forEach((i, k) => { const r = inner + SP * Math.sqrt(k + 0.5); const a = k * 2.39996 + outward;
          x[i] = x[p] + Math.cos(a) * r; y[i] = y[p] + Math.sin(a) * r; });
      }
    }
  }
  relax(x, y, { N, E, src, dst, comm, ekind, K_INF, K_BR }, { iters: 10, cell: 11, ideal: 22, spring: 0.01, cx: ccx, cy: ccy, grav: 0.0 });
  for (let c = 0; c < C; c++) cr[c] = 0;
  for (let i = 0; i < N; i++) { const c = comm[i]; cr[c] = Math.max(cr[c], Math.hypot(x[i] - ccx[c], y[i] - ccy[c])); }

  // node radii (world units) and a collision pass
  const rad = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const t = TYPES[type[i]], w = nweight[i];
    let r = 0.85 + 3.9 * Math.pow(w, 1.5);
    if (t === 'work') r *= 1.25; if (t === 'motif') r = 2.6 + 4.4 * w; if (t === 'passage') r *= 0.8;
    rad[i] = r;
  }
  collide(x, y, rad, 6);


  // ---------- 2. veins are real relations: edge-path bundling over the archive's own edges ----------
  // There are no invented branch points. A relation is either drawn as its own vein (body to body) or
  // carried along a short chain of other real relations (Wallinger et al.'s edge-path bundling); between
  // colonies, relations ride one real artery per pair of colonies. Every vein you can follow joins two
  // named bodies that really are related, and its thickness is the number of relations it carries.
  const nodeJ = null; const J = 0;
  const pairOf = new Map(); const pu = [], pv = [];
  const edgePair = new Int32Array(E).fill(-1);
  for (let e = 0; e < E; e++) {
    const kd = ekind[e]; if (kd === K_INF || kd === K_BR) continue;
    let a = src[e], b = dst[e]; if (a === b) continue; if (a > b) { const t = a; a = b; b = t; }
    const key = a * N + b; let p = pairOf.get(key);
    if (p === undefined) { p = pu.length; pairOf.set(key, p); pu.push(a); pv.push(b); }
    edgePair[e] = p;
  }
  const P = pu.length;
  const plen = new Float64Array(P); for (let p = 0; p < P; p++) plen[p] = Math.hypot(x[pu[p]] - x[pv[p]], y[pu[p]] - y[pv[p]]) + 1e-3;
  const pIntra = (p) => comm[pu[p]] === comm[pv[p]];
  const poff = new Uint32Array(N + 1); for (let p = 0; p < P; p++) if (pIntra(p)) { poff[pu[p] + 1]++; poff[pv[p] + 1]++; }
  for (let i = 0; i < N; i++) poff[i + 1] += poff[i];
  const padjN = new Uint32Array(poff[N]), padjP = new Uint32Array(poff[N]); { const f = poff.slice(0, N);
    for (let p = 0; p < P; p++) if (pIntra(p)) { padjN[f[pu[p]]] = pv[p]; padjP[f[pu[p]]++] = p; padjN[f[pv[p]]] = pu[p]; padjP[f[pv[p]]++] = p; } }
  const skip = new Uint8Array(P), lock = new Uint8Array(P); const pRoute = new Array(P);
  const dist = new Float64Array(N), stamp = new Int32Array(N), prevP = new Int32Array(N); let stp = 0;
  let hk = new Float64Array(1024), hv = new Int32Array(1024);
  const other = (p, v) => pu[p] === v ? pv[p] : pu[p];
  // bounded Dijkstra over not-skipped intra-colony pairs; cost = length² (prefers many short hops)
  function search(s, t, bound, sq) {
    stp++; let hn = 0; dist[s] = 0; stamp[s] = stp; prevP[s] = -1;
    const push = (d, v) => { if (hn >= hk.length) { const k2 = new Float64Array(hk.length * 2); k2.set(hk); hk = k2; const v2 = new Int32Array(hv.length * 2); v2.set(hv); hv = v2; }
      let i = hn++; while (i > 0) { const pa = (i - 1) >> 1; if (hk[pa] <= d) break; hk[i] = hk[pa]; hv[i] = hv[pa]; i = pa; } hk[i] = d; hv[i] = v; };
    push(0, s); let guard = 0;
    while (hn) {
      const d = hk[0], v = hv[0]; const ld = hk[--hn], lv = hv[hn]; let i = 0;
      for (;;) { let l = 2 * i + 1; if (l >= hn) break; if (l + 1 < hn && hk[l + 1] < hk[l]) l++; if (hk[l] >= ld) break; hk[i] = hk[l]; hv[i] = hv[l]; i = l; }
      hk[i] = ld; hv[i] = lv;
      if (d > dist[v]) continue; if (v === t) break; if (++guard > 2500) return null;
      for (let k = poff[v]; k < poff[v + 1]; k++) { const p = padjP[k]; if (skip[p]) continue; const u = padjN[k]; const nd = d + (sq ? plen[p] * plen[p] : plen[p]); if (nd > bound) continue;
        if (stamp[u] !== stp || nd < dist[u]) { stamp[u] = stp; dist[u] = nd; prevP[u] = p; push(nd, u); } }
    }
    if (stamp[t] !== stp) return null;
    const path = []; let v = t, L = 0; while (v !== s) { const p = prevP[v]; path.push(p); L += plen[p]; v = other(p, v); }
    path.reverse(); return { path, L };
  }
  const KDIST = 2.2;
  { const ord = []; for (let p = 0; p < P; p++) if (pIntra(p)) ord.push(p); ord.sort((a, b) => plen[b] - plen[a]);
    for (const p of ord) { if (lock[p]) continue; skip[p] = 1; const r = search(pu[p], pv[p], (KDIST * plen[p]) ** 2, true);
      if (!r || r.L > KDIST * plen[p]) { skip[p] = 0; continue; } for (const q of r.path) lock[q] = 1; pRoute[p] = r.path; } }
  // arteries: one real relation per pair of colonies (between their best-connected bodies)
  const artOf = new Map(); // ca*C+cb (ca<cb) → pair id
  for (let p = 0; p < P; p++) { if (pIntra(p)) continue; let ca = comm[pu[p]], cb = comm[pv[p]]; if (ca > cb) { const t = ca; ca = cb; cb = t; }
    const key = ca * C + cb, q = artOf.get(key); const sc = (pp) => Math.log(1 + deg[pu[pp]]) * Math.log(1 + deg[pv[pp]]) - plen[pp] * 0.002;
    if (q === undefined || sc(p) > sc(q)) artOf.set(key, p); }
  // colony-level bundling of arteries: a pair of colonies may ride a chain of other arteries if it is barely longer
  const cpairs = [...artOf.keys()]; const cpLen = (key) => Math.hypot(ccx[(key / C) | 0] - ccx[key % C], ccy[(key / C) | 0] - ccy[key % C]);
  const cAdj = Array.from({ length: C }, () => []); for (const key of cpairs) { const a = (key / C) | 0, b = key % C; cAdj[a].push([b, key]); cAdj[b].push([a, key]); }
  // the backbone: arteries that pass the Gabriel test (or are needed to connect the plate); the rest ride it
  const cSkip = new Set(), cRoute = new Map(); // key → list of [fromColony, key]
  const backbone = new Set();
  for (const key of cpairs) { const a = (key / C) | 0, b = key % C; const mx = (ccx[a] + ccx[b]) / 2, my = (ccy[a] + ccy[b]) / 2, r2 = ((ccx[a] - ccx[b]) ** 2 + (ccy[a] - ccy[b]) ** 2) / 4; let ok = true;
    for (let o = 0; o < C && ok; o++) { if (o === a || o === b) continue; if ((ccx[o] - mx) ** 2 + (ccy[o] - my) ** 2 < r2 * 0.95) ok = false; } if (ok) backbone.add(key); }
  { const par = Array.from({ length: C }, (_, c) => c); const find = (c) => par[c] === c ? c : (par[c] = find(par[c]));
    for (const key of backbone) par[find((key / C) | 0)] = find(key % C);
    for (const key of [...cpairs].sort((p, q) => cpLen(p) - cpLen(q))) { const a = find((key / C) | 0), b = find(key % C); if (a !== b) { par[a] = b; backbone.add(key); } } }
  const KCOL = 2.0;
  for (const key of cpairs) {
    if (backbone.has(key)) continue; const a = (key / C) | 0, b = key % C, L = cpLen(key);
    const d = new Float64Array(C).fill(Infinity), pr = new Array(C).fill(null); d[a] = 0; const done = new Uint8Array(C);
    for (;;) { let v = -1; for (let c = 0; c < C; c++) if (!done[c] && d[c] < Infinity && (v < 0 || d[c] < d[v])) v = c; if (v < 0 || v === b) break; done[v] = 1;
      for (const [u, k2] of cAdj[v]) { if (!backbone.has(k2)) continue; const nd = d[v] + cpLen(k2); if (nd < d[u]) { d[u] = nd; pr[u] = [v, k2]; } } }
    if (d[b] > L * KCOL) continue;
    const chain = []; let v = b; while (v !== a) { chain.push(pr[v]); v = pr[v][0]; } chain.reverse();
    cSkip.add(key); cRoute.set(key, chain);
  }
  for (const key of cpairs) if (!cSkip.has(key)) { const p = artOf.get(key); skip[p] = 0; } // drawn arteries
  // intra-colony shortest paths over drawn veins (cached per source)
  const treeCache = new Map();
  function treeFrom(s) {
    let t = treeCache.get(s); if (t) return t;
    stp++; dist[s] = 0; stamp[s] = stp; prevP[s] = -1; const loc = new Map([[s, -1]]);
    let hn = 0; const push = (d, v) => { if (hn >= hk.length) { const k2 = new Float64Array(hk.length * 2); k2.set(hk); hk = k2; const v2 = new Int32Array(hv.length * 2); v2.set(hv); hv = v2; }
      let i = hn++; while (i > 0) { const pa = (i - 1) >> 1; if (hk[pa] <= d) break; hk[i] = hk[pa]; hv[i] = hv[pa]; i = pa; } hk[i] = d; hv[i] = v; };
    push(0, s);
    while (hn) { const d = hk[0], v = hv[0]; const ld = hk[--hn], lv = hv[hn]; let i = 0;
      for (;;) { let l = 2 * i + 1; if (l >= hn) break; if (l + 1 < hn && hk[l + 1] < hk[l]) l++; if (hk[l] >= ld) break; hk[i] = hk[l]; hv[i] = hv[l]; i = l; } hk[i] = ld; hv[i] = lv;
      if (d > dist[v]) continue;
      for (let k = poff[v]; k < poff[v + 1]; k++) { const p = padjP[k]; if (skip[p]) continue; const u = padjN[k]; const nd = d + plen[p];
        if (stamp[u] !== stp || nd < dist[u]) { stamp[u] = stp; dist[u] = nd; prevP[u] = p; loc.set(u, p); push(nd, u); } } }
    treeCache.set(s, loc); return loc;
  }
  const intraPath = (s, t) => { if (s === t) return []; const tr = treeFrom(s); if (!tr.has(t)) return null; const out = []; let v = t; while (v !== s) { const p = tr.get(v); out.push(p); v = other(p, v); } return out.reverse(); };
  // route between colonies: u … (intra) … artery … (intra) … v ; returns list of pair ids, or null
  function crossRoute(u, v) {
    let ca = comm[u], cb = comm[v]; const key = Math.min(ca, cb) * C + Math.max(ca, cb);
    const steps = cRoute.has(key) ? cRoute.get(key) : [[Math.min(ca, cb), key]];
    // orient the chain from ca to cb
    let chainCols = [Math.min(ca, cb)]; for (const [, k2] of steps) { const a = (k2 / C) | 0, b = k2 % C; const last = chainCols[chainCols.length - 1]; chainCols.push(a === last ? b : a); }
    const keys = steps.map((s) => s[1]); if (chainCols[0] !== ca) { chainCols.reverse(); keys.reverse(); }
    const out = []; let cur = u;
    for (let q = 0; q < keys.length; q++) {
      const ap = artOf.get(keys[q]); const inA = comm[pu[ap]] === chainCols[q] ? pu[ap] : pv[ap], outB = other(ap, inA);
      const ip = intraPath(cur, inA); if (!ip) return null; out.push(...ip, ap); cur = outB;
    }
    const ip = intraPath(cur, v); if (!ip) return null; out.push(...ip); return out;
  }
  for (let p = 0; p < P; p++) {
    if (pIntra(p)) continue; const ca = comm[pu[p]], cb = comm[pv[p]]; const key = Math.min(ca, cb) * C + Math.max(ca, cb);
    if (artOf.get(key) === p && !cSkip.has(key)) { pRoute[p] = null; continue; }   // a drawn artery
    const r = crossRoute(pu[p], pv[p]);
    if (r) { skip[p] = 1; pRoute[p] = r; } else { skip[p] = 0; pRoute[p] = null; }
  }
  // segments: one per drawn pair; tentative twins for agent-inferred relations; rhizomorphs for bridges
  const segKey = new Map(); const segs = [];
  const getSeg = (cls, a, b, tent = false, twinOf = -1) => {
    const key = (tent ? 't' : '') + cls + ':' + a + '-' + b; let s = segKey.get(key);
    if (s === undefined) { s = segs.length; segs.push({ cls, ka: 'n', ia: a, kb: 'n', ib: b, tent, twinOf, est: 0, inf: 0, br: 0, confW: 0, confSum: 0, nEdges: 0 }); segKey.set(key, s); }
    return s;
  };
  const pairSeg = new Int32Array(P).fill(-1);
  const segOfPair = (p, tent = false) => { if (!tent && pairSeg[p] >= 0) return pairSeg[p]; const cls = pIntra(p) ? SEG_LINK : SEG_CORD;
    if (!tent) return (pairSeg[p] = getSeg(cls, pu[p], pv[p])); return getSeg(cls, pu[p], pv[p], true, getSeg(cls, pu[p], pv[p])); };
  for (let p = 0; p < P; p++) if (!skip[p]) segOfPair(p);
  const edgeSegs = [];
  const routePairs = (p) => (skip[p] && pRoute[p]) ? pRoute[p] : [p];
  for (let e = 0; e < E; e++) {
    const a = src[e], b = dst[e], w = ew[e], kd = ekind[e]; const isInf = kd === K_INF, isBr = kd === K_BR; let list = [];
    if (isBr) list.push(getSeg(SEG_BRIDGE, Math.min(a, b), Math.max(a, b)));
    else if (isInf) {
      if (comm[a] === comm[b] || a === b) list.push(getSeg(SEG_DIRECT, Math.min(a, b), Math.max(a, b), true));
      else { const r = crossRoute(a, b); if (r) for (const p of r) list.push(segOfPair(p, true)); else list.push(getSeg(SEG_DIRECT, Math.min(a, b), Math.max(a, b), true)); }
    } else if (edgePair[e] >= 0) { for (const p of routePairs(edgePair[e])) list.push(segOfPair(p)); }
    for (const s of list) { const sg = segs[s]; sg.nEdges++;
      if (isBr) sg.br += w; else if (isInf) { sg.inf += w * econf[e]; sg.confSum += econf[e] * w; sg.confW += w; } else sg.est += w; }
    edgeSegs.push(list);
  }
  const G = segs.length;

  // ---------- 5. segment geometry ----------
  const endPos = (k, id) => [x[id], y[id]];
  const route = new Float32Array(G * SEG_S * 4); // x, y, hw, along-length (world)
  const segLen = new Float32Array(G), segHW = new Float32Array(G), segCls = new Uint8Array(G);
  const segEst = new Float32Array(G), segInf = new Float32Array(G), segBr = new Float32Array(G), segConf = new Float32Array(G);
  const segEnds = new Int32Array(G * 2); // vertex ids in the growth graph (nodes 0..N-1, junctions N..N+J-1)
  for (let s = 0; s < G; s++) {
    const sg = segs[s]; const [ax, ay] = endPos(sg.ka, sg.ia), [bx, by] = endPos(sg.kb, sg.ib);
    segEnds[s * 2] = sg.ka === 'n' ? sg.ia : N + sg.ia; segEnds[s * 2 + 1] = sg.kb === 'n' ? sg.ib : N + sg.ib;
    const dx = bx - ax, dy = by - ay, L = Math.hypot(dx, dy) + 1e-6, px = -dy / L, py = dx / L;
    const h1 = hash(s * 3 + 1), h2 = hash(s * 7 + 5), h3 = hash(s * 11 + 2);
    let bow = (h1 - 0.5) * 0.22, wig = 0.018 + 0.03 * h2;
    if (sg.cls === SEG_CORD) { bow = (h1 - 0.5) * 0.16; wig = 0.012; }
    if (sg.cls === SEG_BRIDGE) { bow = (h1 < 0.5 ? -1 : 1) * (0.14 + 0.1 * h2); wig = 0.008; }
    if (sg.cls === SEG_STALK) { bow = (h1 - 0.5) * 0.3; wig = 0.03; }
    if (sg.tent && sg.cls === SEG_DIRECT) { bow = (h1 < 0.5 ? -1 : 1) * (0.16 + 0.14 * h2); wig = 0.04; }
    let side = 0;
    if (sg.tent && sg.cls !== SEG_DIRECT) {
      const twin = sg.twinOf >= 0 ? sg.twinOf : undefined;
      const thw = twin !== undefined ? 0.5 + 0.62 * Math.pow(segs[twin].est + 1e-9, 0.46) : 0;
      side = (thw + 2.2) * (h3 < 0.5 ? -1 : 1);
    }
    let hw;
    if (sg.cls === SEG_BRIDGE) hw = 0.5 + 0.62 * Math.pow(sg.br, 0.46);   // a bridge is one relation: as thick as one, told apart by its material
    else if (sg.est > 0) hw = 0.5 + 0.62 * Math.pow(sg.est + 0.35 * sg.inf, 0.46);
    else hw = 0.24 + 0.2 * Math.pow(sg.inf, 0.4);
    segHW[s] = hw; segCls[s] = sg.cls; segEst[s] = sg.est; segInf[s] = sg.inf; segBr[s] = sg.br;
    segConf[s] = sg.confW > 0 ? sg.confSum / sg.confW : 1;
    let acc = 0, lx = ax, ly = ay;
    for (let q = 0; q < SEG_S; q++) {
      const t = q / (SEG_S - 1), it = 1 - t;
      const bend = 4 * t * it * bow * L;
      const wg = Math.sin(t * Math.PI * (2 + Math.floor(h3 * 3))) * Math.sin(t * Math.PI) * wig * L;
      const sd = side * Math.min(1, Math.sin(t * Math.PI) * 2.2);
      const X = ax + dx * t + px * (bend + wg + sd), Y = ay + dy * t + py * (bend + wg + sd);
      acc += Math.hypot(X - lx, Y - ly); lx = X; ly = Y;
      const o = (s * SEG_S + q) * 4;
      // taper at food ends; swell a little at junctions
      const endN0 = sg.ka === 'n', endN1 = sg.kb === 'n';
      let prof = 1;
      if (endN0) prof *= 0.7 + 0.3 * Math.min(1, t * 4); if (endN1) prof *= 0.7 + 0.3 * Math.min(1, it * 4);
      route[o] = X; route[o + 1] = Y; route[o + 2] = hw * prof; route[o + 3] = acc;
    }
    segLen[s] = acc;
  }

  // ---------- 6. growth: Dijkstra from the inoculum (heaviest node of the largest colony) ----------
  const V = N + J;
  const vAdj = Array.from({ length: V }, () => []);
  for (let s = 0; s < G; s++) { const a = segEnds[s * 2], b = segEnds[s * 2 + 1]; vAdj[a].push([b, segLen[s], s]); vAdj[b].push([a, segLen[s], s]); }
  const arrive = new Float64Array(V).fill(Infinity);
  let inoc = 0; for (let i = 0; i < N; i++) if (deg[i] > deg[inoc]) inoc = i;
  const SPEED = 230; // world units per second
  const dijkstra = (start, t0) => {
    const heap = [[t0, start]]; arrive[start] = Math.min(arrive[start], t0);
    while (heap.length) {
      // tiny binary heap
      let top = heap[0]; const last = heap.pop();
      if (heap.length) { heap[0] = last; let i = 0; for (;;) { const l = i * 2 + 1, r = l + 1; let m = i;
        if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r;
        if (m === i) break; [heap[i], heap[m]] = [heap[m], heap[i]]; i = m; } }
      const [d, v] = top; if (d > arrive[v]) continue;
      for (const [u, L] of vAdj[v]) { const nd = d + L / SPEED * (0.85 + 0.3 * hash(u)); if (nd < arrive[u]) { arrive[u] = nd; heap.push([nd, u]);
        let i = heap.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[i], heap[p]] = [heap[p], heap[i]]; i = p; } } }
    }
  };
  dijkstra(inoc, 0.4);
  let maxT = 0; for (let v = 0; v < V; v++) if (arrive[v] < Infinity) maxT = Math.max(maxT, arrive[v]);
  // other components: start from their heaviest member, staggered
  for (let v = 0; v < N; v++) if (arrive[v] === Infinity && vAdj[v].length) { dijkstra(v, 0.8 + hash(v) * maxT * 0.6); }
  const segStart = new Float32Array(G), segDur = new Float32Array(G), segDir = new Uint8Array(G);
  for (let s = 0; s < G; s++) {
    const ta = arrive[segEnds[s * 2]], tb = arrive[segEnds[s * 2 + 1]];
    segDir[s] = ta <= tb ? 0 : 1; segStart[s] = Math.min(ta, tb); segDur[s] = Math.max(0.15, segLen[s] / SPEED);
  }
  let growEnd = 0; for (let s = 0; s < G; s++) growEnd = Math.max(growEnd, segStart[s] + segDur[s]);
  const nodeArrive = new Float32Array(N); for (let i = 0; i < N; i++) nodeArrive[i] = arrive[i] === Infinity ? 0 : arrive[i];

  // ---------- 7. agents: allocated to segments by traffic × length ----------
  const budget = agentsBudget || (N > 6500 ? 1024 * 512 : 1024 * 256);
  const want = new Float64Array(G); let wsum = 0;
  // only established veins carry the organism; bridges, agents' proposals and long single relations are drawn, not grown
  const segN = new Uint16Array(G); for (let s = 0; s < G; s++) segN[s] = Math.min(65535, segs[s].nEdges);
  const fieldSeg = (s) => segEst[s] > 0 && segCls[s] !== SEG_BRIDGE && !(segN[s] <= 1 && segLen[s] > 260);
  for (let s = 0; s < G; s++) {
    if (!fieldSeg(s)) continue; const tr = segEst[s];
    want[s] = segLen[s] * (0.35 + Math.pow(tr, 0.62)); wsum += want[s];
  }
  const counts = new Uint32Array(G); let total = 0;
  for (let s = 0; s < G; s++) { if (!fieldSeg(s)) continue; counts[s] = Math.max(3, Math.round(want[s] / wsum * budget * 0.97)); total += counts[s]; }
  while (total > budget) { // trim the largest
    let m = 0; for (let s = 0; s < G; s++) if (counts[s] > counts[m]) m = s; const cut = Math.min(counts[m] - 3, total - budget, Math.ceil(counts[m] * 0.05)); counts[m] -= cut; total -= cut;
  }
  const AW = 1024, AH = Math.ceil(budget / AW);
  const agents = new Float32Array(AW * AH * 4);
  let k = 0;
  for (let s = 0; s < G; s++) {
    const est = segEst[s], inf = segInf[s], br = segBr[s], tot = est + inf + br;
    for (let q = 0; q < counts[s]; q++) {
      const r = rnd();
      const ch = 0;
      agents[k * 4] = rnd(); agents[k * 4 + 1] = rnd() * 2 - 1; agents[k * 4 + 2] = (rnd() < 0.5 ? 0 : Math.PI) + (rnd() - 0.5) * 0.8; agents[k * 4 + 3] = s * 4 + ch;
      k++;
    }
  }
  const agentCount = k;
  for (; k < AW * AH; k++) { agents[k * 4 + 3] = -1; }

  // ---------- 8. fringe homes: food on a colony's outer margin, facing empty agar ----------
  const grid = new SpatialGrid(x, y, 24);
  const homes = [];
  for (let i = 0; i < N; i++) {
    const c = comm[i]; let ox = x[i] - ccx[c], oy = y[i] - ccy[c]; const od = Math.hypot(ox, oy);
    if (od < cr[c] * 0.45) continue; ox /= od; oy /= od;
    // march outward: distance to the nearest other body within a ±40° cone
    let free = 120;
    grid.near(x[i], y[i], 130, (j) => { if (j === i) return; const dx = x[j] - x[i], dy = y[j] - y[i]; const d = Math.hypot(dx, dy); if (d < 1e-3) return;
      const cos = (dx * ox + dy * oy) / d; if (cos > 0.5 && d < free) free = d; });
    if (free < 22) continue;
    homes.push({ i, ox, oy, reach: Math.min(48, free * 0.4) });
  }
  const FW = 256, FH = N > 6500 ? 256 : 192;
  const fringe = new Float32Array(FW * FH * 4), fspawn = new Float32Array(FW * FH * 4);
  for (let q = 0; q < FW * FH; q++) {
    if (!homes.length) break;
    const h = homes[Math.floor(rnd() * homes.length)];
    const ang = Math.atan2(h.oy, h.ox);
    fspawn[q * 4] = x[h.i]; fspawn[q * 4 + 1] = y[h.i]; fspawn[q * 4 + 2] = ang; fspawn[q * 4 + 3] = h.reach;
    fringe[q * 4] = x[h.i]; fringe[q * 4 + 1] = y[h.i]; fringe[q * 4 + 2] = ang + (rnd() - 0.5) * 2; fringe[q * 4 + 3] = rnd() * h.reach;
  }

  // ---------- 9. extents, plate ----------
  let minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity;
  for (let i = 0; i < N; i++) { minx = Math.min(minx, x[i]); maxx = Math.max(maxx, x[i]); miny = Math.min(miny, y[i]); maxy = Math.max(maxy, y[i]); }
  const pcx = (minx + maxx) / 2, pcy = (miny + maxy) / 2;
  let pr = 0; for (let i = 0; i < N; i++) pr = Math.max(pr, Math.hypot(x[i] - pcx, y[i] - pcy));
  pr += 90;
  const fieldSize = pr * 2 + 60, fieldX = pcx - fieldSize / 2, fieldY = pcy - fieldSize / 2;

  // edge CSR adjacency (for hover)
  const off = new Uint32Array(N + 1); for (let e = 0; e < E; e++) { off[src[e] + 1]++; off[dst[e] + 1]++; }
  for (let i = 0; i < N; i++) off[i + 1] += off[i];
  const adjN = new Uint32Array(E * 2), adjE = new Uint32Array(E * 2), fill = off.slice(0, N);
  for (let e = 0; e < E; e++) { adjN[fill[src[e]]] = dst[e]; adjE[fill[src[e]]++] = e; adjN[fill[dst[e]]] = src[e]; adjE[fill[dst[e]]++] = e; }

  return {
    g, N, E, C, J, G, x, y, rad, comm, type, nprov, nweight, deg, src, dst, ekind, eprov, ew, econf,
    ccx, ccy, cr, csize, P, pu, pv, skip, artOf,
    segs, segN, edgeSegs, route, segLen, segHW, segCls, segEst, segInf, segBr, segConf, segEnds, segStart, segDur, segDir, growEnd, nodeArrive, inoc,
    vAdj, SPEED,
    agents, AW, AH, agentCount, fringe, fspawn, FW, FH, homes: homes.length,
    plate: { x: pcx, y: pcy, r: pr }, field: { x: fieldX, y: fieldY, size: fieldSize },
    off, adjN, adjE, grid,
    ms: performance.now() - t0,
  };
}

export class SpatialGrid {
  constructor(x, y, cell) {
    this.x = x; this.y = y; this.cell = cell; const N = x.length;
    let minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity;
    for (let i = 0; i < N; i++) { minx = Math.min(minx, x[i]); maxx = Math.max(maxx, x[i]); miny = Math.min(miny, y[i]); maxy = Math.max(maxy, y[i]); }
    this.minx = minx - cell; this.miny = miny - cell;
    this.gw = Math.ceil((maxx - minx) / cell) + 3; this.gh = Math.ceil((maxy - miny) / cell) + 3;
    this.head = new Int32Array(this.gw * this.gh).fill(-1); this.next = new Int32Array(N);
    for (let i = 0; i < N; i++) { const c = this.ci(x[i], y[i]); this.next[i] = this.head[c]; this.head[c] = i; }
  }
  ci(px, py) { const gx = Math.max(0, Math.min(this.gw - 1, Math.floor((px - this.minx) / this.cell))), gy = Math.max(0, Math.min(this.gh - 1, Math.floor((py - this.miny) / this.cell))); return gx + gy * this.gw; }
  near(px, py, r, fn) {
    const c = this.cell; const x0 = Math.max(0, Math.floor((px - r - this.minx) / c)), x1 = Math.min(this.gw - 1, Math.floor((px + r - this.minx) / c));
    const y0 = Math.max(0, Math.floor((py - r - this.miny) / c)), y1 = Math.min(this.gh - 1, Math.floor((py + r - this.miny) / c));
    for (let gy = y0; gy <= y1; gy++) for (let gx = x0; gx <= x1; gx++) for (let j = this.head[gx + gy * this.gw]; j >= 0; j = this.next[j]) fn(j);
  }
  nearest(px, py, r, score) { // score(j) → distance-like; returns best j or -1
    let best = -1, bd = Infinity; this.near(px, py, r, (j) => { const d = score(j); if (d < bd) { bd = d; best = j; } }); return best;
  }
}

function collide(x, y, rad, iters) {
  const N = x.length;
  for (let it = 0; it < iters; it++) {
    const grid = new SpatialGrid(x, y, 14);
    for (let i = 0; i < N; i++) {
      grid.near(x[i], y[i], 14, (j) => {
        if (j <= i) return; let dx = x[j] - x[i], dy = y[j] - y[i]; let d = Math.hypot(dx, dy);
        const min = rad[i] + rad[j] + 1.6; if (d >= min) return;
        if (d < 1e-4) { dx = Math.cos(i); dy = Math.sin(i); d = 1; }
        const push = (min - d) * 0.5 / d; const wi = rad[j] / (rad[i] + rad[j]), wj = 1 - wi;
        x[i] -= dx * push * wi; y[i] -= dy * push * wi; x[j] += dx * push * wj; y[j] += dy * push * wj;
      });
    }
  }
}

// spring + short-range repulsion + colony gravity (after the tested dossier recipe §2a)
function relax(x, y, g, o) {
  const { N, E, src, dst, comm } = g;
  const cell = o.cell, cell2 = cell * cell, inv = 1 / cell;
  const fx = new Float32Array(N), fy = new Float32Array(N), next = new Int32Array(N);
  let head = new Int32Array(1);
  for (let it = 0; it < o.iters; it++) {
    const alpha = 1 - it / o.iters, maxStep = cell * 0.5 * alpha + 0.01;
    let minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity;
    for (let i = 0; i < N; i++) { if (x[i] < minx) minx = x[i]; if (x[i] > maxx) maxx = x[i]; if (y[i] < miny) miny = y[i]; if (y[i] > maxy) maxy = y[i]; }
    const gw = Math.floor((maxx - minx) * inv) + 1, gh = Math.floor((maxy - miny) * inv) + 1;
    if (head.length < gw * gh) head = new Int32Array(gw * gh);
    head.fill(-1, 0, gw * gh);
    for (let i = 0; i < N; i++) { const ci = Math.floor((x[i] - minx) * inv) + gw * Math.floor((y[i] - miny) * inv); next[i] = head[ci]; head[ci] = i; }
    fx.fill(0); fy.fill(0);
    for (let i = 0; i < N; i++) {
      const gx = Math.floor((x[i] - minx) * inv), gy = Math.floor((y[i] - miny) * inv);
      for (let oy = -1; oy <= 1; oy++) { const yy = gy + oy; if (yy < 0 || yy >= gh) continue;
        for (let ox = -1; ox <= 1; ox++) { const xx = gx + ox; if (xx < 0 || xx >= gw) continue;
          for (let j = head[xx + gw * yy]; j >= 0; j = next[j]) { if (j <= i) continue;
            let dx = x[j] - x[i], dy = y[j] - y[i]; const d2 = dx * dx + dy * dy; if (d2 >= cell2) continue;
            if (d2 < 1e-6) { dx = (i % 7) - 3 + 0.5; dy = (j % 5) - 2 + 0.5; }
            const d = Math.sqrt(dx * dx + dy * dy), f = 0.5 * (1 - d / cell) * cell / d;
            fx[i] -= dx * f; fy[i] -= dy * f; fx[j] += dx * f; fy[j] += dy * f; } } }
    }
    for (let e = 0; e < E; e++) { const a = src[e], b = dst[e]; const dx = x[b] - x[a], dy = y[b] - y[a]; const d = Math.sqrt(dx * dx + dy * dy) + 1e-6;
      if (g.ekind && (g.ekind[e] === g.K_INF || g.ekind[e] === g.K_BR)) continue; const f = (comm[a] === comm[b] ? (o.spring ?? 0.012) : 0.0) * (d - o.ideal) / d; fx[a] += dx * f; fy[a] += dy * f; fx[b] -= dx * f; fy[b] -= dy * f; }
    for (let i = 0; i < N; i++) { const c = comm[i];
      let sx = fx[i] + (o.cx[c] - x[i]) * (o.grav ?? 0.012), sy = fy[i] + (o.cy[c] - y[i]) * (o.grav ?? 0.012);
      const s = Math.sqrt(sx * sx + sy * sy); if (s > maxStep) { sx *= maxStep / s; sy *= maxStep / s; } x[i] += sx; y[i] += sy; }
  }
}
