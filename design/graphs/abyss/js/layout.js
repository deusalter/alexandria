// layout.js — the colonies' bodies and their places in the water column.
//
// Each colony is grown as a siphonophore from its own data:
//   · the float is the colony's heaviest organism (its hub);
//   · a breadth-first spanning tree over the colony's REAL internal edges gives the body: every stem
//     segment drawn at far zoom is one of these tree edges, so the anatomy is made of true chains;
//   · the float's sub-trees become arms; large sub-trees branch again as side tentacles, small ones
//     hang off the stem as cormidia (bunches), single leaves as beads;
//   · each arm is a clothoid (curvature growing along its length) — long arms coil into spirals;
//     how far they coil comes from how many years the colony's material spans; which way they coil
//     comes from whether the colony is mostly her own hand (sinistral) or mostly books and agents;
//   · organisms with no internal path to the float drift loose around the colony, unattached.
// The colonies are then placed in the column: vertical position = mean year of entry (older is
// deeper), horizontal position chosen to sit near the colonies they share most real edges with.
// Deterministic for a given { nodes, seed }.

export function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const GOLD = 2.39996323;   // golden angle

export function computeLayout(g, t, seed = 1) {
  const N = g.nodes.length, E = g.edges.length, C = g.clusters.length;
  const rand = mulberry32(0x5eab + seed * 977);
  const comm = t.nodeCluster, w = t.nodeWeight, year = t.nodeYear;
  const src = new Uint32Array(E), dst = new Uint32Array(E);
  for (let e = 0; e < E; e++) { src[e] = t.edges[2 * e]; dst[e] = t.edges[2 * e + 1]; }
  const adjOff = t.adjOffsets, adjNb = t.adjNeighbors, adjE = t.adjEdges;

  // a unit: mean neighbour distance (kept close to round one's so semantic zoom levels carry over)
  let area = 0; for (let c = 0; c < C; c++) area += Math.PI * Math.pow(g.clusters[c].r * 1000, 2);
  const spacing = Math.sqrt(area / N) * 1.05;
  const sp = spacing;

  const x = new Float32Array(N), y = new Float32Array(N);
  const treeEdge = new Uint8Array(E);
  const parent = new Int32Array(N).fill(-1);
  const root = new Int32Array(C), hand = new Float32Array(C), turns = new Float32Array(C);
  const members = []; for (let c = 0; c < C; c++) members.push([]);
  for (let i = 0; i < N; i++) members[comm[i]].push(i);
  const size = new Uint32Array(C); for (let c = 0; c < C; c++) size[c] = members[c].length;

  // colony character from data
  const yr = new Float32Array(C), yMin = new Float32Array(C).fill(1e9), yMax = new Float32Array(C).fill(-1e9), human = new Float32Array(C);
  for (let i = 0; i < N; i++) {
    const c = comm[i], yy = year[i] || 2018;
    yr[c] += yy; yMin[c] = Math.min(yMin[c], yy); yMax[c] = Math.max(yMax[c], yy);
    if (t.nodeProvenance[i] === 1) human[c]++;
  }
  for (let c = 0; c < C; c++) { yr[c] /= Math.max(1, size[c]); human[c] /= Math.max(1, size[c]); }
  const humanMed = [...human].sort((a, b) => a - b)[Math.floor(C / 2)];

  const R = new Float32Array(C);   // colony radius (around the float)
  const children = new Array(N);
  const DS = sp * 0.8;           // stem step between consecutive organisms of a chain
  const subSize = new Uint32Array(N);

  // coil: a colony whose material spans more years coils further (ranked across colonies, 0.15 … 1.25)
  { const sp0 = []; for (let c = 0; c < C; c++) sp0.push([c, (yMax[c] - yMin[c]) + 0.001 * members[c].length]); sp0.sort((a, b) => a[1] - b[1]); sp0.forEach(([c], k) => { turns[c] = 0.15 + 1.1 * k / Math.max(1, C - 1); }); }
  for (let c = 0; c < C; c++) {
    const mem = members[c];
    let r0 = mem[0]; for (const i of mem) if (w[i] > w[r0]) r0 = i;
    root[c] = r0;
    // depth-first spanning tree over real intra-colony edges: long true chains, the stems of the body
    const seen = new Set([r0]); const order = [r0]; children[r0] = [];
    const nbs = new Map(), ptr = new Map();
    const nbOf = (u) => { let a = nbs.get(u); if (!a) { a = []; for (let k = adjOff[u]; k < adjOff[u + 1]; k++) { const v = adjNb[k]; if (comm[v] === c) a.push([v, adjE[k]]); } a.sort((p, q) => w[p[0]] - w[q[0]]); nbs.set(u, a); ptr.set(u, 0); } return a; };
    // depth-limited, so a colony grows many arms of bounded length instead of one endless stem
    // the float carries as many arms as its own degree warrants (one more per doubling past 12 chains);
    // the arms grow together, one organism each in turn, each a depth-first walk along true chains
    const rdeg = adjOff[r0 + 1] - adjOff[r0];
    const K = Math.max(1, Math.min(6, 1 + Math.floor(Math.log2(Math.max(1, rdeg / 12)))));
    const maxD = Math.round(8 + 2.6 * Math.sqrt(mem.length / K));
    const starts = nbOf(r0).filter(([v]) => nbOf(v).length > 2).sort((p, q) => w[q[0]] - w[p[0]]).slice(0, K);
    const stacks = [];
    // the bell: the float's own neighbours that have (almost) no other chain inside the colony hang from it directly
    for (const [v, e] of nbOf(r0)) { if (seen.has(v)) continue; if (nbOf(v).length <= 2) { seen.add(v); parent[v] = r0; treeEdge[e] = 1; children[v] = []; children[r0].push(v); order.push(v); } }
    for (const [v, e] of starts) { if (seen.has(v)) continue; seen.add(v); parent[v] = r0; treeEdge[e] = 1; children[v] = []; children[r0].push(v); order.push(v); stacks.push([v]); }
    for (let live = true; live;) {
      live = false;
      for (const st of stacks) {
        while (st.length) {
          const u = st[st.length - 1], a = nbOf(u); let p = ptr.get(u), nx = -1;
          if (st.length <= maxD) while (p < a.length) { const [v, e] = a[p++]; if (!seen.has(v)) { seen.add(v); parent[v] = u; treeEdge[e] = 1; children[v] = []; children[u].push(v); order.push(v); nx = v; break; } }
          ptr.set(u, p);
          if (nx >= 0) { st.push(nx); live = true; break; } else st.pop();
        }
      }
    }
    // whatever the limit left out is attached, breadth-first, to an organism already in the body
    for (let q = 0; q < order.length; q++) {
      const u = order[q];
      for (const [v, e] of nbOf(u)) if (!seen.has(v)) { seen.add(v); parent[v] = u; treeEdge[e] = 1; children[v] = []; children[u].push(v); order.push(v); }
    }
    for (let q = order.length - 1; q >= 0; q--) { const u = order[q]; subSize[u] = 1; for (const v of children[u]) subSize[u] += subSize[v]; }
    const loose = mem.filter((i) => !seen.has(i));

    hand[c] = human[c] >= humanMed ? 1 : -1;

    // the body: the float's own leaves make its bell; every other child starts an arm — a stem laid
    // along the heaviest true chain below it, coiling as it grows, with side chains and cormidia
    placeRoot(r0, rand() * Math.PI * 2, hand[c], turns[c]);
    // loose organisms: no internal path to the float — they drift around it, unattached
    let mr = sp * 3; for (const i of mem) if (seen.has(i)) mr = Math.max(mr, Math.hypot(x[i], y[i]));
    loose.forEach((i, k) => {
      const ang = k * GOLD + rand() * 0.4, rr = mr * (0.55 + 0.5 * Math.sqrt((k + 0.5) / Math.max(1, loose.length)));
      x[i] = Math.cos(ang) * rr; y[i] = Math.sin(ang) * rr;
    });
    let rad = 0; for (const i of mem) rad = Math.max(rad, Math.hypot(x[i], y[i]));
    R[c] = rad + sp * 1.5;
  }


  function leafKids(u) { return children[u].filter((v) => subSize[v] === 1); }
  function sunflower(list, cx, cy, rot, hd, scale) {
    list.forEach((u, k) => { const r = sp * scale * Math.sqrt(k + 0.7), a = rot + hd * k * GOLD; x[u] = cx + Math.cos(a) * r; y[u] = cy + Math.sin(a) * r; });
  }
  function placeRoot(r0, a0, hd, tn) {
    x[r0] = 0; y[r0] = 0;
    const lv = leafKids(r0), arms = children[r0].filter((v) => subSize[v] > 1).sort((p, q) => subSize[q] - subSize[p]);
    sunflower(lv, 0, 0, a0, hd, 0.6);
    const rb = sp * (0.6 * Math.sqrt(lv.length + 0.7) + 0.9);
    // arms share the circle in proportion to the square root of what they carry
    let tot = 0; for (const v of arms) tot += Math.sqrt(subSize[v]);
    let acc = 0;
    for (const v of arms) {
      const sh = Math.sqrt(subSize[v]) / tot, th = a0 + (acc + sh / 2) * Math.PI * 2; acc += sh;
      chain(v, Math.cos(th) * rb, Math.sin(th) * rb, th, 0, hd, tn);
    }
  }
  // lay the heaviest true chain from v as a stem; curvature grows along it, so long stems end in a coil
  function chain(v, px, py, th, level, hd, tn) {
    const path = [v];
    for (let u = v; ;) { let b = -1; for (const q of children[u]) if (subSize[q] > 1 && (b < 0 || subSize[q] > subSize[b])) b = q; if (b < 0) break; path.push(b); u = b; }
    const on = new Set(path);
    // the stem's length, including room for the bunches it carries
    const room = path.map((u) => { const n = leafKids(u).length; return n > 3 ? sp * 0.5 * Math.sqrt(n) : 0; });
    let L = 0; for (let k = 0; k < path.length; k++) L += DS + room[k];
    const T = level ? 0.6 + 0.5 * tn : (0.35 + 1.5 * tn) * Math.PI * 2 * Math.min(1.5, 0.35 + L / (sp * 60));
    const c0 = 0.25 * T / L, c1 = 2.25 * T / L;     // κ(s) = c0 + c1 (s/L)²  → total turn T
    let s = 0, side = level % 2 ? 1 : -1;
    const adv = (d) => { const n = Math.max(1, Math.ceil(d / (sp * 0.2))), h = d / n; for (let j = 0; j < n; j++) { const q = (s + h / 2) / L; th += hd * (c0 + c1 * q * q) * h; px += Math.cos(th) * h; py += Math.sin(th) * h; s += h; } };
    for (let k = 0; k < path.length; k++) {
      const u = path[k];
      adv(room[k] * 0.5);
      x[u] = px; y[u] = py;
      const nx = -Math.sin(th), ny = Math.cos(th), tx = Math.cos(th), ty = Math.sin(th);
      const lv = leafKids(u);
      if (lv.length > 3) {
        // a cormidium: a small sunflower hanging off the stem, outward from the coil
        const o = -hd, d = sp * (0.45 + 0.3 * Math.sqrt(lv.length));
        sunflower(lv, px + nx * o * d, py + ny * o * d, th, hd, 0.45);
      } else lv.forEach((q, j) => { side = -side; x[q] = px + nx * side * sp * 0.7 + tx * (j - 1) * sp * 0.25; y[q] = py + ny * side * sp * 0.7 + ty * (j - 1) * sp * 0.25; });
      for (const q of children[u]) {
        if (on.has(q) || subSize[q] === 1) continue;
        side = -side;
        const bt = th + side * (1.1 + 0.3 * rand());
        chain(q, px + Math.cos(bt) * sp * 0.9, py + Math.sin(bt) * sp * 0.9, bt, level + 1, -side * hd, tn * 0.8);
      }
      adv(DS + room[k] * 0.5);
    }
  }

  // ---- the column: depth = mean year of entry; place colonies near their strongest relations
  const Wt = new Float32Array(C * C);
  for (let e = 0; e < E; e++) { const a = comm[src[e]], b = comm[dst[e]]; if (a !== b) { Wt[a * C + b]++; Wt[b * C + a]++; } }
  let ylo = Infinity, yhi = -Infinity; for (let c = 0; c < C; c++) { ylo = Math.min(ylo, yr[c]); yhi = Math.max(yhi, yr[c]); }
  let A2 = 0; for (let c = 0; c < C; c++) A2 += 4 * R[c] * R[c];
  const frame = A2 / 0.42, Hs = Math.sqrt(frame / 1.55), Ws = Hs * 1.55;
  // depth is ordinal in mean year (older always deeper); the ruler is drawn through the colonies' own (year, depth) pairs
  const byYear = Array.from({ length: C }, (_, c) => c).sort((a, b) => yr[a] - yr[b]);
  const tyOf = new Float32Array(C); byYear.forEach((c, k) => { tyOf[c] = ((k + 0.5) / C - 0.5) * Hs * 0.9; });
  const cxp = new Float32Array(C), cyp = new Float32Array(C), placed = [];
  const ord = Array.from({ length: C }, (_, c) => c).sort((a, b) => size[b] - size[a]);
  for (const c of ord) {
    const ty = tyOf[c];
    let best = null, bestS = Infinity;
    for (let grow = 1; !best && grow < 6; grow += 0.5) {
      for (let k = 0; k < 90; k++) {
        const xx = ((k + 0.5) / 90 - 0.5) * Ws * grow;
        for (const jy of [0, 0.25, -0.25, 0.5, -0.5]) {
          const yy = ty + jy * R[c];
          let ok = true, sc = Math.abs(jy) * 0.5 + Math.abs(xx) / Ws * 0.6;
          let wsum = 0;
          for (const p of placed) {
            const d = Math.hypot(cxp[p] - xx, cyp[p] - yy);
            if (d < R[c] + R[p] + sp * 4 + 0.12 * (R[c] + R[p])) { ok = false; break; }
            const wt = Wt[c * C + p]; sc += wt * d / Ws * 0.05; wsum += wt;
          }
          if (!ok) continue;
          if (sc < bestS) { bestS = sc; best = [xx, yy]; }
        }
      }
    }
    if (!best) best = [placed.length * 3 * R[c], ty];
    cxp[c] = best[0]; cyp[c] = best[1]; placed.push(c);
  }
  for (let i = 0; i < N; i++) { const c = comm[i]; x[i] += cxp[c]; y[i] += cyp[c]; }

  // centre the whole column
  let minx = Infinity, maxx = -Infinity, miny = Infinity, maxy = -Infinity;
  for (let i = 0; i < N; i++) { minx = Math.min(minx, x[i]); maxx = Math.max(maxx, x[i]); miny = Math.min(miny, y[i]); maxy = Math.max(maxy, y[i]); }
  const offx = (minx + maxx) / 2, offy = (miny + maxy) / 2;
  for (let i = 0; i < N; i++) { x[i] -= offx; y[i] -= offy; }
  const ccx = new Float32Array(C), ccy = new Float32Array(C), rx = new Float32Array(C), ry = new Float32Array(C);
  for (let c = 0; c < C; c++) { ccx[c] = cxp[c] - offx; ccy[c] = cyp[c] - offy; rx[c] = x[root[c]]; ry[c] = y[root[c]]; }
  return {
    colonyYear: yr,
    x, y, spacing, src, dst, treeEdge, parent, root,
    bounds: { w: maxx - minx, h: maxy - miny },
    clusters: { x: ccx, y: ccy, r: R, size, rx, ry, hand, turns },
    // the column's depth scale: (mean year, world y) of each colony, sorted by year (monotone)
    depthScale: byYear.map((c) => [yr[c], tyOf[c] - offy]),
  };
}
