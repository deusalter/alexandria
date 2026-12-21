// layout.js — turns the Alexandria graph into a loom: warps (x), rows (y), weft passes (edges).
//
// Units: one warp slot = 1 world unit across; one row = 1 world unit along the cloth.
// y grows downward: the top of the cloth is the oldest weaving, the fell (bottom) is today.

const hash = (i) => { let x = (i | 0) * 0x9e3779b1; x ^= x >>> 16; x = Math.imul(x, 0x85ebca6b); x ^= x >>> 13; x = Math.imul(x, 0xc2b2ae35); x ^= x >>> 16; return (x >>> 0) / 4294967296; };

export const KIND = { contains: 0, wrote: 1, annotates: 2, echoes: 3, cites: 4, recalls: 5, drafts: 6, inferred: 7, bridges: 8 };
export const PROV = { book: 0, human: 1, claude: 2, codex: 3, antigravity: 4 };

// Warp kinds
export const WK = { work: 0, manuscript: 1, motif: 2, notebook: 3, agent: 4, ground: 5, selvedge: 6 };

const AGENT_NAME = { claude: 'Claude', codex: 'Codex', antigravity: 'Antigravity' };

export function weave(A, g, T, opt = {}) {
  const t0 = performance.now();
  const N = g.nodes.length, E = g.edges.length;
  const types = g.types, ti = {}; types.forEach((x, j) => (ti[x] = j));
  const nType = T.nodeType, nClu = T.nodeCluster, nProv = T.nodeProvenance;
  const eS = new Uint32Array(E), eT = new Uint32Array(E);
  for (let e = 0; e < E; e++) { eS[e] = T.edges[2 * e]; eT[e] = T.edges[2 * e + 1]; }
  const eK = T.edgeKind;

  // ---- containment, annotation, authorship ----
  const parent = new Int32Array(N).fill(-1), annot = new Int32Array(N).fill(-1), firstWork = new Int32Array(N).fill(-1);
  for (let e = 0; e < E; e++) {
    const s = eS[e], t = eT[e], k = eK[e];
    if (k === KIND.contains && parent[t] < 0) parent[t] = s;
    else if (k === KIND.annotates && annot[s] < 0) annot[s] = t;
    else if (k === KIND.wrote && firstWork[s] < 0) firstWork[s] = t;
  }
  const root = (i) => { let k = 0; while (parent[i] >= 0 && k++ < 12) i = parent[i]; return i; };

  // ---- sort keys from labels (book order) ----
  const numKey = (label) => {
    const parts = label.split(' · ');
    let key = 0, mul = 1e6, found = false;
    for (let p = 1; p < parts.length && mul >= 1; p++) {
      const m = parts[p].match(/(\d+)/);
      if (m) { key += Math.min(999, +m[1]) * mul; found = true; }
      mul /= 1000;
    }
    return found ? key : -1;
  };
  const dateFrac = (i) => {
    const n = g.nodes[i];
    if (n.ref && A.dateOf) {
      const d = A.dateOf(n.ref);
      if (d && d.length >= 10) { const m = +d.slice(5, 7), day = +d.slice(8, 10); return Math.min(0.999, ((m - 1) * 30.5 + day) / 366); }
    }
    return hash(i * 7 + 3);
  };

  // ---- warps ----
  const warps = [];
  const warpOf = new Int32Array(N).fill(-1);
  const isWarpNode = new Uint8Array(N);
  const isManuscript = (i) => g.nodes[i].provenance === 'human' && nType[i] === ti.work;
  for (let i = 0; i < N; i++) {
    const ty = nType[i];
    if (ty === ti.work || ty === ti.motif) {
      warpOf[i] = warps.length; isWarpNode[i] = 1;
      warps.push({ kind: ty === ti.motif ? WK.motif : (isManuscript(i) ? WK.manuscript : WK.work), node: i, cluster: nClu[i], prov: nProv[i], label: g.nodes[i].label, stations: [] });
    }
  }
  const carriers = new Map();
  const carrier = (kind, cluster, prov) => {
    const key = kind + ':' + cluster + ':' + prov;
    let w = carriers.get(key);
    if (w === undefined) {
      w = warps.length; carriers.set(key, w);
      const cname = g.clusters[cluster].name;
      const label = kind === WK.notebook ? `Her notebooks · ${cname}` : `${AGENT_NAME[g.provenances[prov]] || 'Agent'}’s memory · ${cname}`;
      warps.push({ kind, node: -1, cluster, prov, label, stations: [] });
    }
    return w;
  };

  const key = new Float64Array(N);
  // pass 1: passages, scenes, characters (contained things)
  for (let i = 0; i < N; i++) {
    if (isWarpNode[i]) continue;
    const ty = nType[i];
    if (ty === ti.passage || ty === ti.scene || ty === ti.character) {
      const r = root(i);
      if (r !== i && isWarpNode[r]) {
        warpOf[i] = warpOf[r];
        let k = numKey(g.nodes[i].label);
        if (ty === ti.character) { const p = parent[i]; k = (p >= 0 ? Math.max(0, numKey(g.nodes[p].label)) : 0) + 400 + hash(i) * 100; }
        if (k < 0) k = 5e8 + hash(i) * 1e8; // no locator: after the numbered ones
        // anchor-text blocks hang under their text: keep them inside its key range
        key[i] = k + hash(i + 11) * 1e-3;
      }
    }
  }
  // pass 2: notes beside their passage (khipu pendants), authors at the head of their first work
  for (let i = 0; i < N; i++) {
    if (warpOf[i] >= 0) continue;
    const ty = nType[i];
    if (ty === ti.note && annot[i] >= 0 && warpOf[annot[i]] >= 0 && !isWarpNode[annot[i]]) {
      warpOf[i] = warpOf[annot[i]]; key[i] = key[annot[i]] + 0.2 + (g.nodes[i].year - 2000) * 1e-3 + hash(i) * 1e-4;
    } else if (ty === ti.author && firstWork[i] >= 0 && warpOf[firstWork[i]] >= 0) {
      warpOf[i] = warpOf[firstWork[i]]; key[i] = -1e9;
    }
  }
  // pass 3: notebooks and agent memories
  for (let i = 0; i < N; i++) {
    if (warpOf[i] >= 0) continue;
    const ty = nType[i], prov = g.nodes[i].provenance;
    let w;
    if ((ty === ti.hypothesis || ty === ti.discovery || ty === ti.note) && PROV[prov] >= 2) w = carrier(WK.agent, nClu[i], PROV[prov]);
    else w = carrier(WK.notebook, nClu[i], PROV.human);
    warpOf[i] = w; key[i] = g.nodes[i].year + dateFrac(i);
  }
  for (let i = 0; i < N; i++) if (!isWarpNode[i]) warps[warpOf[i]].stations.push(i);
  for (const w of warps) w.stations.sort((a, b) => key[a] - key[b] || a - b);

  // a book too long for the cloth is warped as several ends side by side (volumes), in order
  {
    let total = 0; for (const w of warps) total += 1;
    const estWidth = total + g.clusters.length * (opt.gap ?? 5);
    const cap = Math.max(40, Math.floor((estWidth / (opt.aspect ?? 2.15)) * 0.86));
    const W0 = warps.length;
    for (let w = 0; w < W0; w++) {
      const wp = warps[w], m = wp.stations.length;
      if (m <= cap) continue;
      const parts = Math.ceil(m / cap), per = Math.ceil(m / parts);
      const all = wp.stations;
      wp.stations = all.slice(0, per); wp.part = 0; wp.parts = parts; wp.group = w;
      for (let p = 1; p < parts; p++) {
        const nw = warps.length;
        warps.push({ kind: wp.kind, node: -1, cluster: wp.cluster, prov: wp.prov, label: wp.label, stations: all.slice(p * per, (p + 1) * per), part: p, parts, group: w });
        for (const i of warps[nw].stations) warpOf[i] = nw;
      }
    }
  }

  // ---- warp affinity ----
  const W = warps.length;
  const wAdj = Array.from({ length: W }, () => new Map());
  for (let e = 0; e < E; e++) {
    const a = warpOf[eS[e]], b = warpOf[eT[e]];
    if (a === b) continue;
    const wt = eK[e] === KIND.bridges ? 0.25 : 1;
    wAdj[a].set(b, (wAdj[a].get(b) || 0) + wt); wAdj[b].set(a, (wAdj[b].get(a) || 0) + wt);
  }
  // volumes of one book stay side by side
  for (let w = 0; w < W; w++) if (warps[w].group !== undefined && warps[w].group !== w) {
    const a = warps[w].group, big = 200;
    wAdj[a].set(w, (wAdj[a].get(w) || 0) + big); wAdj[w].set(a, (wAdj[w].get(a) || 0) + big);
  }

  // ---- cluster order: minimise sum C_ab |pos_a - pos_b| ----
  const CN = g.clusters.length;
  const C = Array.from({ length: CN }, () => new Float64Array(CN));
  const cw = new Float64Array(CN); // band widths
  for (let w = 0; w < W; w++) cw[warps[w].cluster] += 1;
  for (let w = 0; w < W; w++) for (const [b, x] of wAdj[w]) { const ca = warps[w].cluster, cb = warps[b].cluster; if (ca !== cb) C[ca][cb] += x; }
  const GAP = opt.gap ?? 5;
  const bandCenters = (ord) => { const pos = new Float64Array(CN); let x = 0; for (const c of ord) { pos[c] = x + cw[c] / 2; x += cw[c] + GAP; } return pos; };
  const cost = (ord) => { const p = bandCenters(ord); let s = 0; for (let a = 0; a < CN; a++) for (let b = a + 1; b < CN; b++) s += (C[a][b] + C[b][a]) * Math.abs(p[a] - p[b]); return s; };
  // seed: order by seed-layout angle around the centre (clusters arranged on a disc there)
  let order = g.clusters.map((c, i) => i).sort((a, b) => Math.atan2(g.clusters[a].y, g.clusters[a].x) - Math.atan2(g.clusters[b].y, g.clusters[b].x));
  let best = cost(order);
  for (let pass = 0; pass < 6; pass++) {
    let improved = false;
    for (let i = 0; i < CN; i++) for (let j = 0; j < CN; j++) {
      if (i === j) continue;
      const o = order.slice(); const [c] = o.splice(i, 1); o.splice(j, 0, c);
      const v = cost(o); if (v < best - 1e-9) { best = v; order = o; improved = true; }
    }
    if (!improved) break;
  }
  // composition: the heaviest band should not sit against a selvedge — rotate so that the largest
  // cluster falls nearest to the middle without changing adjacencies (reverse if that helps)
  {
    const big = order.reduce((m, c) => (cw[c] > cw[m] ? c : m), order[0]);
    const p = bandCenters(order), total = order.reduce((s, c) => s + cw[c] + GAP, 0);
    if (p[big] < total * 0.5 && cost(order.slice().reverse()) <= best + 1e-6) order = order.slice().reverse();
  }

  // ---- within-cluster seriation: barycentre sweeps + adjacent swaps ----
  const slotX = new Float64Array(W);
  const byCluster = Array.from({ length: CN }, () => []);
  for (let w = 0; w < W; w++) byCluster[warps[w].cluster].push(w);
  const centers = bandCenters(order), bandStart = new Float64Array(CN);
  for (const c of order) bandStart[c] = centers[c] - cw[c] / 2;
  // initial position: seed-layout x of the warp node or mean of its stations
  const seedPos = (w) => { const wp = warps[w]; if (wp.node >= 0) return g.nodes[wp.node].x; let s = 0; for (const i of wp.stations) s += g.nodes[i].x; return wp.stations.length ? s / wp.stations.length : 0; };
  for (const c of order) {
    const list = byCluster[c].sort((a, b) => seedPos(a) - seedPos(b));
    list.forEach((w, k) => (slotX[w] = bandStart[c] + k));
  }
  for (let it = 0; it < 40; it++) {
    for (const c of order) {
      const list = byCluster[c];
      const bary = new Map();
      for (const w of list) {
        let s = 0, m = 0;
        for (const [b, x] of wAdj[w]) { s += slotX[b] * x; m += x; }
        bary.set(w, m > 0 ? 0.65 * s / m + 0.35 * slotX[w] : slotX[w]);
      }
      list.sort((a, b) => bary.get(a) - bary.get(b));
      list.forEach((w, k) => (slotX[w] = bandStart[c] + k));
    }
  }
  const localCost = (w, x) => { let s = 0; for (const [b, v] of wAdj[w]) s += v * Math.abs(x - slotX[b]); return s; };
  for (let pass = 0; pass < 6; pass++) {
    let changed = 0;
    for (const c of order) {
      const list = byCluster[c];
      for (let k = 0; k + 1 < list.length; k++) {
        const a = list[k], b = list[k + 1];
        const xa = slotX[a], xb = slotX[b];
        const before = localCost(a, xa) + localCost(b, xb);
        slotX[a] = xb; slotX[b] = xa;
        const after = localCost(a, xb) + localCost(b, xa);
        if (after < before - 1e-9) { list[k] = b; list[k + 1] = a; changed++; } else { slotX[a] = xa; slotX[b] = xb; }
      }
    }
    if (!changed) break;
  }
  // shift so the first warp is at slot 0 (+ selvedge room), make integer
  let minX = Infinity, maxX = -Infinity;
  for (let w = 0; w < W; w++) { minX = Math.min(minX, slotX[w]); maxX = Math.max(maxX, slotX[w]); }
  const SELV = 4;
  for (let w = 0; w < W; w++) warps[w].x = Math.round(slotX[w] - minX) + SELV;
  const width = Math.round(maxX - minX) + 1 + 2 * SELV;

  // ---- rows: canon-table alignment with order preserved on every warp ----
  let maxM = 0; for (const w of warps) maxM = Math.max(maxM, w.stations.length);
  const ASPECT = opt.aspect ?? 2.15;
  const GAPY = 0.92;
  const L = Math.max(width / ASPECT, maxM * GAPY * 1.12);
  // time quantile: cloth woven is proportional to what entered the archive
  const tval = new Float64Array(N);
  const stationList = [];
  for (let i = 0; i < N; i++) if (!isWarpNode[i]) { tval[i] = g.nodes[i].year + dateFrac(i); stationList.push(i); }
  const byT = stationList.slice().sort((a, b) => tval[a] - tval[b]);
  const yt = new Float64Array(N);
  byT.forEach((i, k) => (yt[i] = (0.02 + 0.96 * (k + 0.5) / byT.length) * L));
  const y = new Float64Array(N);
  // station neighbours on other warps (warp-nodes impose no row)
  const nb = Array.from({ length: N }, () => []);
  for (let e = 0; e < E; e++) {
    const s = eS[e], t = eT[e];
    if (isWarpNode[s] || isWarpNode[t] || warpOf[s] === warpOf[t]) continue;
    const wt = eK[e] === KIND.bridges ? 0.15 : (eK[e] === KIND.inferred ? 0.6 : 1);
    nb[s].push(t, wt); nb[t].push(s, wt);
  }
  const isotonic = (vals, gap, lo, hi) => {
    // PAV for non-decreasing with minimum spacing, then clamp into [lo, hi]
    const m = vals.length; if (!m) return vals;
    gap = Math.min(gap, (hi - lo) / Math.max(1, m));
    const z = vals.map((v, k) => v - k * gap);
    const bv = [], bw = [], bn = [];
    for (let k = 0; k < m; k++) {
      bv.push(z[k]); bw.push(1); bn.push(1);
      while (bv.length > 1 && bv[bv.length - 2] > bv[bv.length - 1]) {
        const v2 = bv.pop(), w2 = bw.pop(), n2 = bn.pop();
        const v1 = bv.pop(), w1 = bw.pop(), n1 = bn.pop();
        bv.push((v1 * w1 + v2 * w2) / (w1 + w2)); bw.push(w1 + w2); bn.push(n1 + n2);
      }
    }
    const out = new Array(m); let k = 0;
    for (let b = 0; b < bv.length; b++) for (let j = 0; j < bn[b]; j++, k++) out[k] = bv[b] + k * gap;
    const shiftLo = lo - out[0]; if (shiftLo > 0) for (let j = 0; j < m; j++) out[j] += shiftLo;
    const shiftHi = out[m - 1] - hi; if (shiftHi > 0) for (let j = 0; j < m; j++) out[j] -= shiftHi;
    for (let j = 0; j < m; j++) out[j] = Math.max(lo + j * gap * 0, out[j]);
    return out;
  };
  const alignWarps = (target) => {
    for (const w of warps) {
      const st = w.stations; if (!st.length) continue;
      const out = isotonic(st.map((i) => target[i]), GAPY, 0.6, L - 0.6);
      st.forEach((i, k) => (y[i] = out[k]));
    }
  };
  alignWarps(yt);
  const target = new Float64Array(N);
  const ALPHA = opt.timePull ?? 0.3;
  const ITER = opt.iterations ?? 36;
  for (let it = 0; it < ITER; it++) {
    for (const i of stationList) {
      const a = nb[i]; let s = 0, m = 0;
      for (let k = 0; k < a.length; k += 2) { s += y[a[k]] * a[k + 1]; m += a[k + 1]; }
      const pull = m > 0 ? s / m : y[i];
      const alpha = m > 0 ? ALPHA : 0.6;
      target[i] = alpha * yt[i] + (1 - alpha) * (0.25 * y[i] + 0.75 * pull);
    }
    // re-spread: smoothing shrinks everything toward the middle; equalise to uniform quantiles
    const ord = stationList.slice().sort((a, b) => target[a] - target[b]);
    ord.forEach((i, k) => (target[i] = (0.02 + 0.96 * (k + 0.5) / ord.length) * L));
    if (opt.free) for (const w of warps) w.stations.sort((a, b) => target[a] - target[b]);
    alignWarps(target);
  }

  // ---- node positions ----
  const nx = new Float32Array(N), ny = new Float32Array(N);
  for (let i = 0; i < N; i++) { const w = warps[warpOf[i]]; nx[i] = w.x; ny[i] = isWarpNode[i] ? 0 : y[i]; }
  // warp extents (dyed segment) from first to last station / attachment
  for (const w of warps) { w.y0 = Infinity; w.y1 = -Infinity; for (const i of w.stations) { w.y0 = Math.min(w.y0, y[i]); w.y1 = Math.max(w.y1, y[i]); } }

  // ---- wefts ----
  // modes: 0 = S-curve between stations, 1 = horizontal pass to a warp-node's thread,
  //        2 = heading band (warp to warp), 3 = loop on its own warp
  const wefts = [];
  const headEdges = [];
  let implicit = 0;
  for (let e = 0; e < E; e++) {
    const s = eS[e], t = eT[e], k = eK[e];
    const ws = warpOf[s], wt = warpOf[t];
    const ws_ = isWarpNode[s], wt_ = isWarpNode[t];
    const sameBook = (warps[ws].group ?? ws) === (warps[wt].group ?? wt);
    if (sameBook && ws !== wt && (k === KIND.contains || k === KIND.annotates || k === KIND.wrote || ws_ || wt_)) { implicit++; continue; }
    if (ws === wt) {
      // the warp itself carries contains / annotates / wrote between things on one thread
      if (k === KIND.contains || k === KIND.annotates || k === KIND.wrote || ws_ || wt_) { implicit++; continue; }
      const ya = y[s], yb = y[t];
      wefts.push({ e, mode: 3, x0: warps[ws].x, y0: Math.min(ya, yb), x1: warps[ws].x, y1: Math.max(ya, yb), a: ya <= yb ? s : t, b: ya <= yb ? t : s });
      continue;
    }
    if (ws_ && wt_) { headEdges.push(e); continue; }
    if (ws_ || wt_) {
      const st = ws_ ? t : s, wn = ws_ ? s : t;
      const xw = warps[warpOf[wn]].x, xs = warps[warpOf[st]].x, yy = y[st];
      const w = warps[warpOf[wn]]; w.y0 = Math.min(w.y0, yy); w.y1 = Math.max(w.y1, yy);
      wefts.push({ e, mode: 1, x0: Math.min(xs, xw), y0: yy, x1: Math.max(xs, xw), y1: yy, a: xs <= xw ? st : wn, b: xs <= xw ? wn : st });
      continue;
    }
    const xa = warps[ws].x, xb = warps[wt].x;
    const lr = xa <= xb;
    wefts.push({ e, mode: 0, x0: lr ? xa : xb, y0: lr ? y[s] : y[t], x1: lr ? xb : xa, y1: lr ? y[t] : y[s], a: lr ? s : t, b: lr ? t : s });
  }
  // heading band: interval packing of warp-to-warp passes, shortest first
  // grouped by the region the pass leaves (so the heading reads as bands of one dye), longest first within a group
  const bandRank = new Map(order.map((c, i) => [c, i]));
  const spanOf = (p) => Math.abs(warps[warpOf[eS[p]]].x - warps[warpOf[eT[p]]].x);
  headEdges.sort((p, q) => (bandRank.get(nClu[eS[p]]) - bandRank.get(nClu[eS[q]])) || (spanOf(q) - spanOf(p)));
  const rowsEnd = [];
  const rowOcc = []; // per row: array of [x0,x1]
  const HEAD_PITCH = 0.5;
  for (const e of headEdges) {
    const xa = warps[warpOf[eS[e]]].x, xb = warps[warpOf[eT[e]]].x;
    const x0 = Math.min(xa, xb), x1 = Math.max(xa, xb);
    let r = 0;
    for (; r < rowOcc.length; r++) { if (!rowOcc[r].some(([a, b]) => x0 < b + 1.5 && x1 > a - 1.5)) break; }
    if (r === rowOcc.length) rowOcc.push([]);
    rowOcc[r].push([x0, x1]);
    const yy = -1.2 - r * HEAD_PITCH;
    wefts.push({ e, mode: 2, x0, y0: yy, x1, y1: yy, a: xa <= xb ? eS[e] : eT[e], b: xa <= xb ? eT[e] : eS[e] });
  }
  const headRows = rowOcc.length;
  const headTop = -1.2 - headRows * HEAD_PITCH - 0.8;
  void rowsEnd;
  // warp-node heads also get a row in the heading band: their own knot sits at the top of the cloth
  for (const w of warps) {
    if (!isFinite(w.y0)) { w.y0 = 0.6; w.y1 = 2.6; }
    if (w.node >= 0) { nx[w.node] = w.x; ny[w.node] = -0.45; }
  }
  // fan offsets: several passes leaving one knot spread a little so they do not merge into one
  const fanCount = new Map();
  const fanKey = (node, side) => node * 2 + side;
  for (const f of wefts) { if (f.mode === 2) continue; fanCount.set(fanKey(f.a, 1), (fanCount.get(fanKey(f.a, 1)) || 0) + 1); fanCount.set(fanKey(f.b, 0), (fanCount.get(fanKey(f.b, 0)) || 0) + 1); }
  const fanIdx = new Map();
  for (const f of wefts) {
    if (f.mode === 2 || f.mode === 3) { f.f0 = 0; f.f1 = 0; continue; }
    const ka = fanKey(f.a, 1), kb = fanKey(f.b, 0);
    const na = fanCount.get(ka), nbb = fanCount.get(kb);
    const ia = fanIdx.get(ka) || 0, ib = fanIdx.get(kb) || 0; fanIdx.set(ka, ia + 1); fanIdx.set(kb, ib + 1);
    const sp = (n) => Math.min(0.2, 0.75 / Math.max(1, n));
    f.f0 = isWarpNode[f.a] ? 0 : (ia - (na - 1) / 2) * sp(na);
    f.f1 = isWarpNode[f.b] ? 0 : (ib - (nbb - 1) / 2) * sp(nbb);
  }

  // year ruler: where each year begins on the time axis the rows are pulled toward
  const yearRows = [];
  for (let yr = 2011; yr <= 2026; yr++) {
    let first = Infinity; for (const i of stationList) if (g.nodes[i].year === yr) first = Math.min(first, yt[i]);
    if (isFinite(first)) yearRows.push({ year: yr, y: first });
  }
  // dye mask: one texel per warp slot per row; a warp is dyed where it carries knots (space-dyed)
  const maskRows = Math.ceil(L) + 2;
  const mask = new Uint8Array(width * maskRows);
  for (const i of stationList) {
    const xs = warps[warpOf[i]].x, yy = y[i];
    for (let r = Math.floor(yy - 2.5); r <= Math.ceil(yy + 2.5); r++) {
      if (r < 0 || r >= maskRows) continue;
      const v = Math.max(0, 1 - Math.abs(r + 0.5 - yy) / 2.8);
      const k = r * width + xs; mask[k] = Math.min(255, mask[k] + Math.round(v * 200));
    }
  }
  // cluster bands
  const bands = order.map((c) => {
    let x0 = Infinity, x1 = -Infinity;
    for (const w of byCluster[c]) { x0 = Math.min(x0, warps[w].x); x1 = Math.max(x1, warps[w].x); }
    return { cluster: c, name: g.clusters[c].name, motif: g.clusters[c].motif, x0, x1, count: g.clusters[c].size };
  });

  // ---- the summary weave ----
  // Brocade: for every warp slot and every row (one unit of cloth, two ground picks), count the real relations
  // that pass across that warp there. A pass inside its own region is counted along its whole path; a pass that
  // leaves its region is counted only for three warps at each end (its stub) and is carried by a cord.
  // Dye index: 0 linen (contains/wrote/annotates), 3 echoes, 4 cites, 5 recalls, 6 drafts,
  // 7/9/10 inferred by Claude/Codex/Antigravity, 8 bridge she made or sealed (gold), 11 bridge an agent proposed (silver).
  const NK = 12, ROWH = 1;
  const bRows = Math.ceil(L + 2);
  const cnt = new Float32Array(width * bRows * NK);
  const eP = T.edgeProvenance;
  const dyeIdx = (e) => {
    const k = eK[e];
    if (k === KIND.inferred) return eP[e] === PROV.codex ? 9 : eP[e] === PROV.antigravity ? 10 : 7;
    if (k === KIND.bridges) return eP[e] === PROV.human ? 8 : 11;
    if (k === KIND.wrote || k === KIND.contains || k === KIND.annotates) return 0;
    return k;
  };
  const dep = (x, yy, d) => { const r = Math.floor(yy / ROWH); if (r < 0 || r >= bRows || x < 0 || x >= width) return; cnt[(r * width + x) * NK + d] += 1; };
  const cordMap = new Map();
  const STUB = 3;
  for (let fi = 0; fi < wefts.length; fi++) {
    const f = wefts[fi];
    if (f.mode === 2) continue;                       // the heading band is its own record
    const d = dyeIdx(f.e);
    f.dye = d;
    if (f.mode === 3) { dep(f.x0, f.y0, d); dep(f.x0, f.y1, d); f.local = 1; continue; }
    const ca = warps[warpOf[f.a]].cluster, cb = warps[warpOf[f.b]].cluster;
    const len = f.x1 - f.x0;
    if (ca === cb) {
      f.local = 1;
      for (let x = f.x0; x <= f.x1; x++) dep(x, f.y0 + (f.y1 - f.y0) * (len ? (x - f.x0) / len : 0), d);
      continue;
    }
    f.local = 0;
    for (let s = 0; s <= Math.min(STUB, len); s++) { dep(f.x0 + s, f.y0, d); dep(f.x1 - s, f.y1, d); }
    const lo = Math.min(ca, cb), hi = Math.max(ca, cb);
    const key = lo * 64 + hi;
    let c = cordMap.get(key);
    if (!c) { c = { lo, hi, n: 0, rows: [], xl: [], xh: [], dyes: new Float32Array(NK), wefts: [] }; cordMap.set(key, c); }
    c.n++; c.rows.push((f.y0 + f.y1) / 2); c.dyes[d]++; c.wefts.push(fi);
    const aIsLo = warps[warpOf[f.a]].cluster === lo;
    c.xl.push(aIsLo ? f.x0 : f.x1); c.xh.push(aIsLo ? f.x1 : f.x0);
    f.cord = key;
  }
  const median = (a) => { const s = a.slice().sort((p, q) => p - q); return s[s.length >> 1]; };
  const cords = [];
  for (const [key, c] of cordMap) {
    const xa = median(c.xl), xb = median(c.xh);
    let d1 = 0, d2 = -1;
    for (let k = 0; k < NK; k++) if (c.dyes[k] > c.dyes[d1]) d1 = k;
    for (let k = 0; k < NK; k++) if (k !== d1 && c.dyes[k] > 0 && (d2 < 0 || c.dyes[k] > c.dyes[d2])) d2 = k;
    cords.push({ key, lo: c.lo, hi: c.hi, gold: c.dyes[8], silver: c.dyes[11], n: c.n, x0: Math.min(xa, xb), x1: Math.max(xa, xb), y: median(c.rows), d1, d2: d2 < 0 ? d1 : d2,
      share: d2 < 0 ? 1 : c.dyes[d1] / (c.dyes[d1] + c.dyes[d2]), dyes: Array.from(c.dyes), wefts: c.wefts });
  }
  // cords never share a row: nudge each to the nearest free row (interval packing on half-unit rows)
  cords.sort((p, q) => q.n - p.n);
  const cordOcc = new Map();
  for (const c of cords) {
    for (let k = 0; k < 400; k++) {
      const yy = Math.round(c.y * 2) / 2 + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 0.5;
      if (yy < 0.5 || yy > L - 0.5) continue;
      const occ = cordOcc.get(yy) || [];
      if (occ.some(([a, b]) => c.x0 < b + 2 && c.x1 > a - 2)) continue;
      occ.push([c.x0, c.x1]); cordOcc.set(yy, occ); c.y = yy; break;
    }
  }
  // per cell: the commonest dye over a 3×3 neighbourhood (so patches hold together), the second dye and its share,
  // and the density of the cell itself
  const broc = new Uint8Array(width * bRows * 4);
  const tot = new Float32Array(width * bRows);
  for (let i = 0; i < width * bRows; i++) { let s = 0; for (let k = 0; k < NK; k++) s += cnt[i * NK + k]; tot[i] = s; }
  const acc = new Float32Array(NK);
  for (let r = 0; r < bRows; r++) for (let x = 0; x < width; x++) {
    const i = r * width + x;
    if (tot[i] <= 0) continue;
    acc.fill(0);
    for (let dr = -1; dr <= 1; dr++) for (let dx = -1; dx <= 1; dx++) {
      const rr = r + dr, xx = x + dx; if (rr < 0 || rr >= bRows || xx < 0 || xx >= width) continue;
      const j = rr * width + xx, wgt = dr === 0 && dx === 0 ? 2 : 1;
      for (let k = 0; k < NK; k++) acc[k] += cnt[j * NK + k] * wgt;
    }
    let d1 = 0; for (let k = 1; k < NK; k++) if (acc[k] > acc[d1]) d1 = k;
    let d2 = -1; for (let k = 0; k < NK; k++) if (k !== d1 && (d2 < 0 || acc[k] > acc[d2])) d2 = k;
    const sh = acc[d2] > 0 ? acc[d2] / (acc[d1] + acc[d2]) : 0;
    broc[i * 4] = d1; broc[i * 4 + 1] = Math.min(255, Math.round(64 * Math.sqrt(tot[i])));
    broc[i * 4 + 2] = acc[d2] > 0 ? d2 : d1; broc[i * 4 + 3] = Math.round(sh * 255);
  }

  // the same weave in blocks of 4 warps × 4 rows, for far zoom: a block is dyed in its commonest kind, filled as
  // densely as its count (the far view is this pattern, and nothing else, so it is always the true aggregate)
  const CF = 4, cw4 = Math.ceil(width / CF), cr4 = Math.ceil(bRows / CF);
  const brocC = new Uint8Array(cw4 * cr4 * 4);
  for (let br = 0; br < cr4; br++) for (let bx = 0; bx < cw4; bx++) {
    acc.fill(0); let t = 0;
    for (let r = br * CF; r < Math.min(bRows, br * CF + CF); r++) for (let x = bx * CF; x < Math.min(width, bx * CF + CF); x++) {
      const j = r * width + x; for (let k = 0; k < NK; k++) acc[k] += cnt[j * NK + k]; t += tot[j];
    }
    if (t <= 0) continue;
    let d1 = 0; for (let k = 1; k < NK; k++) if (acc[k] > acc[d1]) d1 = k;
    let d2 = -1; for (let k = 0; k < NK; k++) if (k !== d1 && (d2 < 0 || acc[k] > acc[d2])) d2 = k;
    const i = br * cw4 + bx;
    brocC[i * 4] = d1; brocC[i * 4 + 1] = Math.min(255, Math.round(40 * Math.sqrt(t)));
    brocC[i * 4 + 2] = acc[d2] > 0 ? d2 : d1; brocC[i * 4 + 3] = Math.round((acc[d2] > 0 ? acc[d2] / (acc[d1] + acc[d2]) : 0) * 255);
  }

  return {
    N, E, warps, warpOf, isWarpNode, nx, ny, wefts, implicit, width, L, headTop, headRows, yearRows, bands, order, mask, maskRows,
    parent, annot, key, cords, broc, brocRows: bRows, brocCount: cnt, NK, brocC, brocCW: cw4, brocCR: cr4, ms: performance.now() - t0,
  };
}
