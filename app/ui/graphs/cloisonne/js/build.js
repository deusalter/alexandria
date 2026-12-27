// build.js — Cloisonné: from the archive to a window of leaded glass.
// Hierarchy (bloom > lot > cell), importance-sized circle layout, exact power diagram (weighted Voronoi),
// the lead network as a graph, and routing of gold seams along it. Pure JS, deterministic.

import { LAST_YEAR } from '../../years.js';

export const KIND = { contains: 0, wrote: 1, annotates: 2, echoes: 3, cites: 4, recalls: 5, drafts: 6, inferred: 7, bridges: 8, links: 9 };
export const KIND_NAMES = ['contains', 'wrote', 'annotates', 'echoes', 'cites', 'recalls', 'drafts', 'inferred', 'bridges', 'links'];
export const TYPE_NAMES = ['work', 'author', 'passage', 'note', 'memory', 'scene', 'character', 'motif', 'hypothesis', 'discovery'];
export const PROV_NAMES = ['book', 'human', 'claude', 'codex', 'antigravity'];
// lead classes
export const LEAD = { frame: 0, came: 1, lot: 2, bloom: 3, plain: 4 };

const GA = Math.PI * (3 - Math.sqrt(5));
function rng(a) { return function () { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const hash = (i) => { let x = Math.imul(i ^ 0x9e3779b9, 0x85ebca6b); x ^= x >>> 13; x = Math.imul(x, 0xc2b2ae35); x ^= x >>> 16; return (x >>> 0) / 4294967296; };

// Deep stained-glass jewel tones for blooms so glass stays rich under backlight. sRGB hex. The first ten can be told apart at a glance;
// the others are further sheets of those colours, for a larger library.
const LIVE_GLASS = [
  '#9a0b26', '#5c2a9a', '#b8780c', '#145e2c', '#1a2f96', '#d0480c', '#006c76', '#a2164f',
  '#6e8212', '#8f4c12', '#2149b0', '#c8380e', '#2d7c36', '#561f62', '#0a8592', '#760e1e',
];
/** How different two sheets are to the eye: their distance in Oklab, the hue counting most. */
const lab = LIVE_GLASS.map((h) => {
  const [r, g, b] = hexToRgb(h).map((v) => v ** 2.2), l = Math.cbrt(0.4122 * r + 0.5363 * g + 0.0815 * b), m = Math.cbrt(0.2119 * r + 0.6807 * g + 0.1074 * b), s = Math.cbrt(0.0883 * r + 0.2817 * g + 0.63 * b);
  return [0.4 * (0.2105 * l + 0.7936 * m - 0.0041 * s), 1.978 * l - 2.4286 * m + 0.4506 * s, 0.0259 * l + 0.7828 * m - 0.8087 * s];
});
export const apart = (a, b) => Math.hypot(lab[a][0] - lab[b][0], lab[a][1] - lab[b][1], lab[a][2] - lab[b][2]);
const ALIKE = 0.1;
/** The sheet each book is cut from: a colour of its own as long as there are any, and never one like that of a book beside it. */
export function chooseGlass(blooms) {
  const taken = [], used = LIVE_GLASS.map(() => 0);
  for (const [c, at] of blooms.entries()) {
    if (at.opal) { taken.push(c % LIVE_GLASS.length); continue; }
    const rate = (k) => {
      let least = 1;
      for (const [o, by] of taken.entries()) if (!blooms[o].opal) {
        const beside = Math.hypot(at.x - blooms[o].x, at.y - blooms[o].y) < (at.r + blooms[o].r) * 1.35;
        least = Math.min(least, apart(k, by) + (beside ? 0 : ALIKE * 0.8));
      }
      return Math.min(least, ALIKE * 1.5) - used[k] * 1e-3;   // different enough is enough: then they take turns
    };
    let best = 0;
    for (let k = 1; k < LIVE_GLASS.length; k++) if (rate(k) > rate(best) + 1e-9) best = k;
    used[best]++;
    taken.push(best);
  }
  return taken;
}

function hexToRgb(h) { const n = parseInt(h.slice(1), 16); return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255]; }
function rgbToHsl([r, g, b]) {
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b); let h = 0, s = 0; const l = (mx + mn) / 2;
  if (mx !== mn) { const d = mx - mn; s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
    h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; h /= 6; }
  return [h, s, l];
}
function hslToRgb([h, s, l]) {
  if (s === 0) return [l, l, l];
  const f = (p, q, t) => { if (t < 0) t += 1; if (t > 1) t -= 1; if (t < 1 / 6) return p + (q - p) * 6 * t; if (t < 1 / 2) return q; if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6; return p; };
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
  return [f(p, q, h + 1 / 3), f(p, q, h), f(p, q, h - 1 / 3)];
}
const clamp01 = (x) => Math.max(0, Math.min(1, x));
const toLin = (c) => c.map((v) => Math.pow(v, 2.2));

// ------------------------------------------------------------------------------------------------
export function buildWorld(A, { n = 5000, seed = 1, progress = null, local = null, relead = null } = {}) {
  const T = {}; let tt = performance.now();
  const lap = (k) => { const now = performance.now(); T[k] = +(now - tt).toFixed(1); tt = now; };
  const g = A.makeGraph({ nodes: n, seed });
  const t = A.graphToTyped(g);
  lap('graph');
  const N = g.nodes.length, E = g.edges.length, C = g.clusters.length;
  const src = new Uint32Array(E), dst = new Uint32Array(E);
  for (let e = 0; e < E; e++) { src[e] = t.edges[2 * e]; dst[e] = t.edges[2 * e + 1]; }
  const ek = t.edgeKind, ep = t.edgeProvenance, econf = t.edgeConfidence;
  const type = t.nodeType, cl = t.nodeCluster, prov = t.nodeProvenance, deg = t.nodeDegree, year = t.nodeYear;
  const off = t.adjOffsets, adj = t.adjNeighbors, adjE = t.adjEdges;
  const real = new Uint8Array(N);
  for (let i = 0; i < N; i++) real[i] = g.nodes[i].ref ? 1 : 0;

  // ---------------------------------------------------------------- hierarchy: bloom > lot > cell
  const members = Array.from({ length: C }, () => []);
  for (let i = 0; i < N; i++) members[cl[i]].push(i);
  const motifNode = new Int32Array(C).fill(-1);
  for (let i = 0; i < N; i++) if (g.nodes[i].ref && g.nodes[i].ref === g.clusters[cl[i]].motif) motifNode[cl[i]] = i;
  for (let c = 0; c < C; c++) if (motifNode[c] < 0) { let b = -1; for (const i of members[c]) if (b < 0 || deg[i] > deg[b]) b = i; motifNode[c] = b; }
  const HEADTYPE = new Set([0, 7, 9, 4, 5, 8, 6]); // work motif discovery memory scene hypothesis character
  const isHead = new Uint8Array(N);
  for (let c = 0; c < C; c++) {
    const m = members[c];
    if (g.clusters[c]?.kind === 'folder') {
      // Group folder-region lots by real subfolder name (`subName`) so zooming nearer opens real subfolders cleanly.
      const bySub = new Map();
      for (const i of m) {
        const sn = g.nodes[i]?.subName || '';
        if (!bySub.has(sn)) bySub.set(sn, []);
        bySub.get(sn).push(i);
      }
      const subHeads = [];
      for (const list of bySub.values()) {
        let best = list[0];
        for (const i of list) if (deg[i] > deg[best]) best = i;
        subHeads.push({ h: best, size: list.length });
      }
      subHeads.sort((a, b) => b.size - a.size || deg[b.h] - deg[a.h]);
      subHeads.slice(0, 24).forEach(({ h }) => { isHead[h] = 1; });
      if (motifNode[c] >= 0) isHead[motifNode[c]] = 1;
      continue;
    }
    const degs = m.map((i) => deg[i]).sort((a, b) => a - b);
    const p90 = degs[Math.floor(degs.length * 0.9)] || 0;
    const thr = Math.max(12, p90 + 1);
    const cand = m.filter((i) => i === motifNode[c] || (HEADTYPE.has(type[i]) && (deg[i] >= thr || (type[i] === 0 && deg[i] >= 8))));
    cand.sort((a, b) => deg[b] - deg[a]);
    const cap = Math.max(6, Math.min(30, Math.round(Math.sqrt(m.length) * 0.9)));
    cand.slice(0, cap).forEach((i) => { isHead[i] = 1; });
    if (motifNode[c] >= 0) isHead[motifNode[c]] = 1;
  }
  const lotOf = new Int32Array(N).fill(-1); // index of head node
  for (let i = 0; i < N; i++) if (isHead[i]) lotOf[i] = i;
  // Assign folder-region notes directly to their subfolder's head lot before generic edge propagation.
  for (let c = 0; c < C; c++) {
    if (g.clusters[c]?.kind !== 'folder') continue;
    const headBySub = new Map();
    for (const i of members[c]) if (isHead[i]) { const sn = g.nodes[i]?.subName || ''; if (!headBySub.has(sn)) headBySub.set(sn, i); }
    for (const i of members[c]) if (lotOf[i] < 0) { const h = headBySub.get(g.nodes[i]?.subName || ''); if (h !== undefined) lotOf[i] = h; }
  }
  const STRUCT = [KIND.contains, KIND.annotates, KIND.drafts, KIND.wrote];
  for (let pass = 0; pass < 4; pass++) {
    for (let i = 0; i < N; i++) {
      if (lotOf[i] >= 0) continue;
      let best = -1, bestRank = 9;
      for (let k = off[i]; k < off[i + 1]; k++) {
        const j = adj[k], e = adjE[k];
        if (cl[j] !== cl[i] || lotOf[j] < 0) continue;
        const r = STRUCT.indexOf(ek[e]);
        if (r >= 0 && r < bestRank) { bestRank = r; best = lotOf[j]; }
      }
      if (best >= 0) lotOf[i] = best;
    }
  }
  for (let pass = 0; pass < 3; pass++) {
    for (let i = 0; i < N; i++) {
      if (lotOf[i] >= 0) continue;
      const votes = new Map();
      for (let k = off[i]; k < off[i + 1]; k++) {
        const j = adj[k];
        if (cl[j] !== cl[i] || lotOf[j] < 0) continue;
        const h = lotOf[j]; votes.set(h, (votes.get(h) || 0) + (h === motifNode[cl[i]] ? 0.4 : 1));
      }
      let best = -1, bv = 0;
      for (const [h, v] of votes) if (v > bv || (v === bv && best >= 0 && deg[h] < deg[best])) { bv = v; best = h; }
      if (best >= 0) lotOf[i] = best;
    }
  }
  for (let i = 0; i < N; i++) if (lotOf[i] < 0) lotOf[i] = motifNode[cl[i]];
  // lot ids
  const lotIndex = new Map(); const lotHead = [], lotCluster = [], lotMembers = [];
  for (let c = 0; c < C; c++) {
    const heads = members[c].filter((i) => lotOf[i] === i).sort((a, b) => (a === motifNode[c] ? -1 : b === motifNode[c] ? 1 : deg[b] - deg[a]));
    for (const h of heads) { lotIndex.set(h, lotHead.length); lotHead.push(h); lotCluster.push(c); lotMembers.push([]); }
  }
  const lot = new Int32Array(N);
  for (let i = 0; i < N; i++) { lot[i] = lotIndex.get(lotOf[i]); lotMembers[lot[i]].push(i); }
  const L = lotHead.length;
  const mainLot = new Int32Array(C).fill(-1); for (let c = 0; c < C; c++) if (motifNode[c] >= 0) mainLot[c] = lotIndex.get(motifNode[c]);
  lap('hierarchy');

  // ---------------------------------------------------------------- importance → area
  const TYPEMUL = [1.2, 0.8, 1.0, 0.85, 1.0, 1.0, 0.95, 1.35, 0.95, 1.1];
  const area = new Float64Array(N);
  let asum = 0;
  const degExp = 0.72;
  for (let i = 0; i < N; i++) { area[i] = (1 + 0.6 * Math.pow(deg[i], degExp)) * TYPEMUL[type[i]]; asum += area[i]; }
  // Make the person's own work the largest, calmest field in the centre rather than a tiny 3-cell speck beside big books.
  if (C > 1) {
    const clArea = new Float64Array(C);
    for (let i = 0; i < N; i++) clArea[cl[i]] += area[i];
    let refMax = 0;
    for (let c = 0; c < C; c++) if (!g.clusters[c]?.ownWork && clArea[c] > refMax) refMax = clArea[c];
    if (refMax > 0) {
      for (let c = 0; c < C; c++) {
        const ow = g.clusters[c]?.ownWork || 0;
        if (!ow || clArea[c] <= 0) continue;
        const want = refMax * (ow === 1 ? 1.15 : ow === 2 ? 0.62 : 0.42);
        if (clArea[c] < want) {
          const mul = Math.min(28, want / clArea[c]);
          for (const i of members[c]) {
            const delta = area[i] * (mul - 1);
            area[i] += delta;
            asum += delta;
          }
        }
      }
    }
  }
  const A0 = 100, ascale = asum > 0 ? A0 * N / asum : 1;
  const rr = new Float64Array(N);
  for (let i = 0; i < N; i++) { area[i] *= ascale; rr[i] = Math.sqrt(area[i] / Math.PI); }
  const PACK = 0.83;
  const meanR = Math.sqrt(A0 / Math.PI);

  // ---------------------------------------------------------------- lots inside blooms
  const clR = new Float64Array(C);
  const lotX = new Float64Array(L), lotY = new Float64Array(L), lotR = new Float64Array(L), lotA = new Float64Array(L);
  for (let l = 0; l < L; l++) { let s = 0; for (const i of lotMembers[l]) s += area[i]; lotA[l] = s; lotR[l] = Math.sqrt(s / (Math.PI * PACK)); }
  // inter-lot weights
  const lotW = new Map();
  for (let e = 0; e < E; e++) { const a = lot[src[e]], b = lot[dst[e]]; if (a === b || lotCluster[a] !== lotCluster[b]) continue; const k = a < b ? a * L + b : b * L + a; lotW.set(k, (lotW.get(k) || 0) + 1); }
  for (let c = 0; c < C; c++) {
    const ls = []; for (let l = 0; l < L; l++) if (lotCluster[l] === c) ls.push(l);
    const m = mainLot[c];
    if (m < 0 || !ls.length) continue;
    const others = ls.filter((l) => l !== m).sort((a, b) => lotA[b] - lotA[a]);
    let cum = lotA[m] / PACK;
    lotX[m] = 0; lotY[m] = 0;
    others.forEach((l, k) => { const rad = Math.sqrt((cum + lotA[l] / PACK / 2) / Math.PI); const th = k * GA + c * 1.7; lotX[l] = rad * Math.cos(th); lotY[l] = rad * Math.sin(th); cum += lotA[l] / PACK; });
    for (let it = 0; it < 220; it++) {
      const alpha = 1 - it / 220;
      for (let a = 0; a < ls.length; a++) for (let b = a + 1; b < ls.length; b++) {
        const la = ls[a], lb = ls[b];
        let dx = lotX[lb] - lotX[la], dy = lotY[lb] - lotY[la]; let d = Math.sqrt(dx * dx + dy * dy) + 1e-6; dx /= d; dy /= d;
        const min = (lotR[la] + lotR[lb]) * 0.98;
        let f = 0;
        if (d < min) f = -(min - d) * 0.5;
        else { const w = lotW.get(la < lb ? la * L + lb : lb * L + la) || 0; if (w) f = Math.min(0.3, 0.02 * w) * alpha * (d - min) * 0.2; }
        const ma = la === m ? 0 : lb === m ? 1 : lotA[lb] / (lotA[la] + lotA[lb]);
        const mb = la === m ? 1 : lb === m ? 0 : 1 - ma;
        lotX[la] += dx * f * ma; lotY[la] += dy * f * ma; lotX[lb] -= dx * f * mb; lotY[lb] -= dy * f * mb;
      }
      for (const l of ls) if (l !== m) { lotX[l] *= 1 - 0.012 * alpha; lotY[l] *= 1 - 0.012 * alpha; }
    }
  }

  // ---------------------------------------------------------------- cells inside lots, in bloom-local coordinates
  const x = new Float64Array(N), y = new Float64Array(N);
  const isNb = new Uint8Array(N);
  for (let l = 0; l < L; l++) {
    const h = lotHead[l];
    const ox = lotX[l], oy = lotY[l];
    for (let k = off[h]; k < off[h + 1]; k++) isNb[adj[k]] = 1;
    const ms = lotMembers[l].filter((i) => i !== h).sort((a, b) => (isNb[b] - isNb[a]) || (deg[b] - deg[a]) || (a - b));
    for (let k = off[h]; k < off[h + 1]; k++) isNb[adj[k]] = 0;
    x[h] = ox; y[h] = oy;
    let cum = area[h] / PACK;
    const th0 = hash(l) * 6.283;
    ms.forEach((i, k) => {
      const rad = Math.sqrt((cum + area[i] / PACK / 2) / Math.PI);
      const th = th0 + k * GA;
      x[i] = ox + rad * Math.cos(th); y[i] = oy + rad * Math.sin(th);
      cum += area[i] / PACK;
    });
  }
  // ---- the cartoon (progress for a watcher): provisional bloom centres before packing, then the real ones
  const offX = new Float64Array(C), offY = new Float64Array(C);
  { const est = new Float64Array(C); for (let i = 0; i < N; i++) est[cl[i]] += area[i];
    let dA = 0; for (let c = 0; c < C; c++) { est[c] = Math.sqrt(est[c] / (Math.PI * 0.8)); dA += Math.PI * (est[c] + meanR * 0.7) ** 2; }
    const HW0 = Math.sqrt(dA / 0.8 * 1.6) / 2, HH0 = HW0 / 1.6;
    for (let c = 0; c < C; c++) { offX[c] = g.clusters[c].x * HW0 * 0.64; offY[c] = g.clusters[c].y * HH0 * 0.64; } }
  let lastEmit = -1e9;
  const emit = (stage, force) => {
    if (!progress) return; const now = performance.now(); if (!force && now - lastEmit < 70) return; lastEmit = now;
    const px = new Float32Array(N), py = new Float32Array(N);
    for (let i = 0; i < N; i++) { px[i] = x[i] + offX[cl[i]]; py[i] = y[i] + offY[cl[i]]; }
    progress({ type: 'pts', stage, x: px, y: py }, [px.buffer, py.buffer]);
  };
  if (progress) { const r = Float32Array.from(rr), c8 = Int32Array.from(cl), re = Uint8Array.from(real);
    progress({ type: 'cartoon', N, C, r, cl: c8, real: re, names: g.clusters.map((c) => c.name), edges: E }, [r.buffer, c8.buffer, re.buffer]); emit('drawing the cartoon', true); }
  // the lot centres each cell is tethered to (bloom-local)
  const lcx = new Float64Array(N), lcy = new Float64Array(N);
  for (let i = 0; i < N; i++) { lcx[i] = lotX[lot[i]]; lcy[i] = lotY[lot[i]]; }
  // relax each bloom on its own: collision on true radii, springs on its relations, gravity to lot and bloom centre
  const intra = Array.from({ length: C }, () => []);
  for (let e = 0; e < E; e++) if (cl[src[e]] === cl[dst[e]]) intra[cl[src[e]]].push(e);
  // a re-leading keeps every bloom's inner arrangement exactly (cells, lots, adjacency inside the bloom): only blooms move
  if (local) { x.set(local.x); y.set(local.y); clR.set(local.clR); lotX.set(local.lotX); lotY.set(local.lotY); emit('the panes are out of the lead', true); }
  else for (let c = 0; c < C; c++) {
    const ids = members[c];
    relaxCells(ids, x, y, rr, area, 70, (it, alpha, fx, fy, idx) => {
      for (const e of intra[c]) {
        const a = src[e], b = dst[e];
        const dx = x[b] - x[a], dy = y[b] - y[a]; const d = Math.sqrt(dx * dx + dy * dy) + 1e-6;
        const ideal = (rr[a] + rr[b]) * 1.02; if (d <= ideal) continue;
        const f = (lot[a] === lot[b] ? 0.05 : 0.012) * alpha * (d - ideal) / d;
        const wa = area[b] / (area[a] + area[b]), wb = 1 - wa;
        fx[idx[a]] += dx * f * wa; fy[idx[a]] += dy * f * wa; fx[idx[b]] -= dx * f * wb; fy[idx[b]] -= dy * f * wb;
      }
      for (let k = 0; k < ids.length; k++) {
        const i = ids[k];
        const kt = isHead[i] ? 0.08 : 0.012;
        fx[k] += (lcx[i] - x[i]) * kt - x[i] * 0.004 * alpha;
        fy[k] += (lcy[i] - y[i]) * kt - y[i] * 0.004 * alpha;
      }
    }, () => emit('drawing the cartoon'));
    relaxCells(ids, x, y, rr, area, 12, null);
    emit('drawing the cartoon', true);
    // bloom radius: what holds the cells, measured
    let R = 0; for (const i of ids) R = Math.max(R, Math.hypot(x[i], y[i]) + rr[i]);
    clR[c] = R;
  }

  const localOut = { x: Float64Array.from(x), y: Float64Array.from(y), clR: Float64Array.from(clR), lotX: Float64Array.from(lotX), lotY: Float64Array.from(lotY) };
  // ---------------------------------------------------------------- blooms on the window
  const clW = new Float64Array(C * C);
  for (let e = 0; e < E; e++) { const a = cl[src[e]], b = cl[dst[e]]; if (a !== b) { clW[a * C + b]++; clW[b * C + a]++; } }
  const gap = meanR * 1.4;
  let discA = 0; for (let c = 0; c < C; c++) discA += Math.PI * (clR[c] + gap / 2) ** 2;
  const ASPECT = 1.82;
  const rectA = discA / 0.8;
  const HW = Math.sqrt(rectA * ASPECT) / 2, HH = HW / ASPECT;
  const ownPrimary = g.clusters.findIndex((c) => c && c.ownWork === 1);
  const cx = new Float64Array(C), cy = new Float64Array(C);
  for (let c = 0; c < C; c++) { cx[c] = c === ownPrimary ? 0 : g.clusters[c].x * HW * 0.8; cy[c] = c === ownPrimary ? 0 : g.clusters[c].y * HH * 0.8; }
  // an agent's re-leading starts from where the blooms stand now and adds its own pulls (presentation, declared on the window)
  const RL = relead || null;
  if (RL && RL.start) for (let c = 0; c < C; c++) { cx[c] = RL.start[0][c] / 0.8; cy[c] = RL.start[1][c] / 0.8; }
  const pullW = new Float64Array(C * C); if (RL && RL.pull) for (const [a, b, w] of RL.pull) { pullW[a * C + b] += w; pullW[b * C + a] += w; }
  const goalX = RL && RL.goal ? RL.goal : null;   // [[c, gx, gy, w], ...] in units of the half-window
  const keepRel = RL && RL.dropRelations ? 0 : 1;
  if (progress) progress({ type: 'stage', stage: 'packing the blooms' });
  for (let it = 0; it < 700; it++) {
    const alpha = 1 - it / 700;
    if (progress && it % 20 === 0) { for (let c = 0; c < C; c++) { offX[c] = cx[c] * 0.8; offY[c] = cy[c] * 0.8; } emit('packing the blooms'); }
    for (let a = 0; a < C; a++) for (let b = a + 1; b < C; b++) {
      let dx = cx[b] - cx[a], dy = cy[b] - cy[a]; const d = Math.sqrt(dx * dx + dy * dy) + 1e-6; dx /= d; dy /= d;
      const min = clR[a] + clR[b] + gap;
      let f = 0;
      if (d < min) f = -(min - d) * 0.5;
      else f = (keepRel * Math.min(0.25, 0.004 * clW[a * C + b]) + Math.min(0.6, pullW[a * C + b])) * alpha * (d - min) * 0.25;
      const pinA = !RL && a === ownPrimary, pinB = !RL && b === ownPrimary;
      const sa = clR[a] * clR[a], sb = clR[b] * clR[b];
      const ma = pinA ? 0 : pinB ? 1 : sb / (sa + sb), mb = pinB ? 0 : pinA ? 1 : 1 - ma;
      cx[a] += dx * f * ma; cy[a] += dy * f * ma; cx[b] -= dx * f * mb; cy[b] -= dy * f * mb;
    }
    if (goalX) for (const [c, gx, gy, w] of goalX) { cx[c] += (gx * HW - cx[c]) * w * alpha; cy[c] += (gy * HH - cy[c]) * w * alpha; }
    for (let c = 0; c < C; c++) {
      if (!RL && c === ownPrimary) { cx[c] = 0; cy[c] = 0; continue; }
      cx[c] *= 1 - 0.002 * alpha; cy[c] *= 1 - 0.002 * alpha;
      const lx = HW - clR[c] - gap * 0.5, ly = HH - clR[c] - gap * 0.5;
      if (lx > 0) cx[c] = Math.max(-lx, Math.min(lx, cx[c])); else cx[c] *= 0.9;
      if (ly > 0) cy[c] = Math.max(-ly, Math.min(ly, cy[c])); else cy[c] *= 0.9;
    }
  }
  const SQ = 0.94; for (let c = 0; c < C; c++) { cx[c] *= SQ; cy[c] *= SQ; }
  for (let i = 0; i < N; i++) { x[i] += cx[cl[i]]; y[i] += cy[cl[i]]; }
  offX.fill(0); offY.fill(0); emit('settling the window', true);
  for (let l = 0; l < L; l++) { lotX[l] += cx[lotCluster[l]]; lotY[l] += cy[lotCluster[l]]; }
  // blooms may now overlap at their ragged rims: settle the whole window, collision only
  { const all = Array.from({ length: N }, (_, i) => i);
    const pullK = 0.014;
    relaxCells(all, x, y, rr, area, 60, (it, alpha, fx, fy) => { for (let i = 0; i < N; i++) { const c = cl[i]; fx[i] += (cx[c] - x[i]) * pullK * alpha; fy[i] += (cy[c] - y[i]) * pullK * alpha; } }, () => emit('settling the window'));
    relaxCells(all, x, y, rr, area, 24, null, () => emit('settling the window')); }
  emit('settling the window', true);
  lap('layout');

  // ---------------------------------------------------------------- the window: bounds, plain glass between blooms
  let bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity;
  if (N > 0) {
    for (let i = 0; i < N; i++) { bx0 = Math.min(bx0, x[i] - rr[i]); bx1 = Math.max(bx1, x[i] + rr[i]); by0 = Math.min(by0, y[i] - rr[i]); by1 = Math.max(by1, y[i] + rr[i]); }
    const margin = meanR * 1.4;
    bx0 -= margin; by0 -= margin; bx1 += margin; by1 += margin;
  } else {
    const emptyH = meanR * 18, emptyW = emptyH * ASPECT;
    bx0 = -emptyW; bx1 = emptyW; by0 = -emptyH; by1 = emptyH;
  }
  // pad to the aspect
  { const w = bx1 - bx0, h = by1 - by0; if (w / h < ASPECT) { const d = (h * ASPECT - w) / 2; bx0 -= d; bx1 += d; } else { const d = (w / ASPECT - h) / 2; by0 -= d; by1 += d; } }
  const sv = meanR * 2.3;
  const vx = [], vy = [], vr = [];
  {
    const cell = sv, inv = 1 / cell;
    const gw = Math.ceil((bx1 - bx0) * inv) + 2, gh = Math.ceil((by1 - by0) * inv / 0.88) + 2;
    const buckets = new Array(gw * gh);
    let rmax = 0; for (let i = 0; i < N; i++) rmax = Math.max(rmax, rr[i]);
    for (let i = 0; i < N; i++) { const k = Math.floor((x[i] - bx0) * inv) + gw * Math.floor((y[i] - by0) * inv); (buckets[k] ||= []).push(i); }
    const R = rng(seed * 7919 + 13);
    const reach = Math.ceil((rmax + sv) * inv);
    for (let gy = 0; gy < gh; gy++) for (let gx = 0; gx < gw; gx++) {
      const px = bx0 + (gx + 0.5 + (R() - 0.5) * 0.7) * cell + (gy & 1 ? cell * 0.5 : 0), py = by0 + (gy + 0.5 + (R() - 0.5) * 0.7) * cell * 0.88;
      if (px < bx0 || px > bx1 || py < by0 || py > by1) continue;
      let gapMin = Infinity;
      const bgx = Math.floor((px - bx0) * inv), bgy = Math.floor((py - by0) * inv);
      for (let yy = Math.max(0, bgy - reach); yy <= Math.min(gh - 1, bgy + reach) && gapMin > 0; yy++) for (let xx = Math.max(0, bgx - reach); xx <= Math.min(gw - 1, bgx + reach); xx++) {
        const b = buckets[xx + gw * yy]; if (!b) continue;
        for (const j of b) { const gd = Math.hypot(px - x[j], py - y[j]) - rr[j]; if (gd < gapMin) gapMin = gd; }
      }
      if (gapMin > sv * 0.62) { vx.push(px); vy.push(py); vr.push(sv * (0.42 + R() * 0.16)); }
    }
  }
  const V = vx.length, S = N + V;
  const SX = new Float64Array(S), SY = new Float64Array(S), SW = new Float64Array(S);
  for (let i = 0; i < N; i++) { SX[i] = x[i]; SY[i] = y[i]; SW[i] = rr[i] * rr[i]; }
  for (let k = 0; k < V; k++) { SX[N + k] = vx[k]; SY[N + k] = vy[k]; SW[N + k] = vr[k] * vr[k]; }
  lap('plain');

  if (progress) progress({ type: 'stage', stage: 'cutting the glass', bounds: [bx0, by0, bx1, by1], S: N + vx.length });
  // ---------------------------------------------------------------- exact power diagram (half-plane clipping)
  const polys = new Array(S);
  let siteGrid;
  {
    let rmax = 0; for (let s = 0; s < S; s++) rmax = Math.max(rmax, Math.sqrt(SW[s]));
    const cell = meanR * 3, inv = 1 / cell;
    const gw = Math.ceil((bx1 - bx0) * inv) + 2, gh = Math.ceil((by1 - by0) * inv) + 2;
    const head = new Int32Array(gw * gh).fill(-1), next = new Int32Array(S);
    for (let s = 0; s < S; s++) { const k = Math.floor((SX[s] - bx0) * inv) + gw * Math.floor((SY[s] - by0) * inv); next[s] = head[k]; head[k] = s; }
    siteGrid = { head, next, gw, gh, inv, x0: bx0, y0: by0, rmax };
    // A few sites (the hubs) reach far; the rest only trouble their neighbours. The far ones are kept in a list, so that
    // nobody has to look through the whole neighbourhood of a hub for them.
    const rs = Array.from(SW, Math.sqrt).sort((a, b) => a - b)[Math.floor(S * 0.97)] || rmax;
    const far = [], isFar = new Uint8Array(S);
    for (let s = 0; s < S; s++) if (SW[s] > rs * rs) { isFar[s] = 1; far.push(s); }
    const near = (xi, yi, q, visit) => {
      const gx0 = Math.max(0, Math.floor((xi - q - bx0) * inv)), gx1 = Math.min(gw - 1, Math.floor((xi + q - bx0) * inv));
      const gy0 = Math.max(0, Math.floor((yi - q - by0) * inv)), gy1 = Math.min(gh - 1, Math.floor((yi + q - by0) * inv));
      for (let gy = gy0; gy <= gy1; gy++) for (let gx = gx0; gx <= gx1; gx++) for (let j = head[gx + gw * gy]; j >= 0; j = next[j]) if (!isFar[j]) visit(j);
    };
    // Legalise weights: no record may sit so deep inside a neighbour's power disc that its cell vanishes.
    // If the bisector to j would fall closer than a quarter of the way to j, j's weight is lowered.
    // (Area is then no longer exactly proportional to importance for those few crowded cells; said in NOTES.)
    for (let pass = 0; pass < 3; pass++) {
      let fixed = 0;
      for (let i = 0; i < N; i++) {
        const xi = SX[i], yi = SY[i], wi = SW[i];
        const lower = (j) => {
          if (j === i) return;
          const dx = SX[j] - xi, dy = SY[j] - yi, d2 = dx * dx + dy * dy;
          if (d2 < 1e-12) return;
          if (d2 + wi - SW[j] < 0.5 * d2) { SW[j] = wi + 0.5 * d2; fixed++; }
        };
        near(xi, yi, rs * 1.4143, lower);   // farther than that a small site's disc cannot reach
        for (const j of far) lower(j);
      }
      if (!fixed) break;
    }
    const candD = [], candJ = [];
    for (let i = 0; i < S; i++) {
      const xi = SX[i], yi = SY[i], wi = SW[i], ri = Math.sqrt(wi);
      let poly, q = (ri + rs) * 1.45 + sv;
      const consider = (j) => {
        if (j === i) return;
        const dx = SX[j] - xi, dy = SY[j] - yi, d2 = dx * dx + dy * dy;
        if (d2 < 1e-12) return;
        const d = Math.sqrt(d2);
        const tb = (d2 + wi - SW[j]) / (2 * d);        // distance from site i to the power bisector
        if (tb < q) { candD.push(tb); candJ.push(j); }
      };
      const cut = () => {
        const ord = candJ.map((_, k) => k).sort((a, b) => candD[a] - candD[b]);
        let reach = Infinity;
        poly = [bx0, by0, -1, bx1, by0, -1, bx1, by1, -1, bx0, by1, -1];
        for (const k of ord) {
          if (candD[k] > reach) break;
          const j = candJ[k];
          const ax = 2 * (SX[j] - xi), ay = 2 * (SY[j] - yi);
          const b = SX[j] * SX[j] + SY[j] * SY[j] - xi * xi - yi * yi + wi - SW[j];
          poly = clipPoly(poly, ax, ay, b, j);
          if (poly.length === 0) return 0;
          let m = 0; for (let v = 0; v < poly.length; v += 3) { const dx = poly[v] - xi, dy = poly[v + 1] - yi; m = Math.max(m, dx * dx + dy * dy); }
          reach = Math.sqrt(m);
        }
        return reach;
      };
      // first the sites close by and the far-reaching ones; wider only if the cell could still be cut from farther away
      for (; ; q *= 1.5) {
        candD.length = 0; candJ.length = 0;
        near(xi, yi, q, consider); for (const j of far) consider(j);
        const reach = cut();
        if (reach <= (q * q + wi - rs * rs) / (2 * q) || q > bx1 - bx0 + by1 - by0) break;
      }
      polys[i] = poly;
    }
  }
  lap('power');

  // ---------------------------------------------------------------- per-cell geometry: area, inscribed circle
  const cellArea = new Float64Array(S), incX = new Float64Array(S), incY = new Float64Array(S), incR = new Float64Array(S);
  const na = [], nb = [], nc = [], dirX = [], dirY = [];
  for (let dd = 0; dd < 8; dd++) { dirX.push(Math.cos(dd * Math.PI / 4)); dirY.push(Math.sin(dd * Math.PI / 4)); }
  for (let i = 0; i < S; i++) {
    const p = polys[i]; const m = p.length / 3;
    if (m < 3) { incX[i] = SX[i]; incY[i] = SY[i]; incR[i] = 0; continue; }
    let a2 = 0, gx = 0, gy = 0;
    for (let k = 0; k < m; k++) { const k2 = (k + 1) % m; const cr = p[k * 3] * p[k2 * 3 + 1] - p[k2 * 3] * p[k * 3 + 1]; a2 += cr; gx += (p[k * 3] + p[k2 * 3]) * cr; gy += (p[k * 3 + 1] + p[k2 * 3 + 1]) * cr; }
    cellArea[i] = Math.abs(a2) / 2;
    let px = gx / (3 * a2), py = gy / (3 * a2);
    for (let k = 0; k < m; k++) {   // the distance to each edge is na·x + nb·y + nc
      const k2 = (k + 1) % m, ax = p[k * 3], ay = p[k * 3 + 1], ex = p[k2 * 3] - ax, ey = p[k2 * 3 + 1] - ay, len = Math.sqrt(ex * ex + ey * ey) || 1e-9;
      na[k] = -ey / len; nb[k] = ex / len; nc[k] = (ey * ax - ex * ay) / len;
    }
    const f = (qx, qy) => { let mn = Infinity; for (let k = 0; k < m; k++) { const d = na[k] * qx + nb[k] * qy + nc[k]; if (d < mn) mn = d; } return mn; };
    let best = f(px, py), step = Math.sqrt(cellArea[i]) * 0.25;
    for (let it = 0; it < 26; it++) {
      let moved = false;
      for (let dd = 0; dd < 8; dd++) { const qx = px + dirX[dd] * step, qy = py + dirY[dd] * step; const v = f(qx, qy); if (v > best) { best = v; px = qx; py = qy; moved = true; } }
      if (!moved) step *= 0.5;
    }
    incX[i] = px; incY[i] = py; incR[i] = Math.max(0, best);
  }
  lap('inscribe');
  if (progress) progress({ type: 'stage', stage: 'running the lead' });

  // ---------------------------------------------------------------- the lead network: weld vertices, build edge graph
  const vKey = new Map(); const LX = [], LY = [];
  const Q = 1 / (meanR * 1e-3);
  const weld = (px, py) => {
    const kx = Math.round(px * Q), ky = Math.round(py * Q);
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const v = vKey.get((kx + dx) * 73856093 ^ (ky + dy) * 19349663); if (v !== undefined && Math.abs(LX[v] - px) < 2 / Q && Math.abs(LY[v] - py) < 2 / Q) return v; }
    const id = LX.length; LX.push(px); LY.push(py); vKey.set(kx * 73856093 ^ ky * 19349663, id); return id;
  };
  const cellVerts = new Array(S);
  const edgeMap = new Map(); const LE_a = [], LE_b = [], LE_c0 = [], LE_c1 = [];
  let totalCV = 0;
  for (let i = 0; i < S; i++) totalCV += polys[i].length / 3;
  const cvOff = new Int32Array(S + 1), cvData = new Int32Array(totalCV), cvNb = new Int32Array(totalCV);
  let cvo = 0;
  for (let i = 0; i < S; i++) {
    const p = polys[i]; const m = p.length / 3; const vs = new Int32Array(m);
    cvOff[i] = cvo;
    for (let k = 0; k < m; k++) {
      const vid = weld(p[k * 3], p[k * 3 + 1]);
      vs[k] = vid;
      cvData[cvo] = vid;
      cvNb[cvo] = p[k * 3 + 2];
      cvo++;
    }
    cellVerts[i] = vs;
    for (let k = 0; k < m; k++) {
      const a = vs[k], b = vs[(k + 1) % m]; if (a === b) continue;
      const key = a < b ? a * 4194304 + b : b * 4194304 + a;
      let eId = edgeMap.get(key);
      if (eId === undefined) { eId = LE_a.length; edgeMap.set(key, eId); LE_a.push(a); LE_b.push(b); LE_c0.push(i); LE_c1.push(p[k * 3 + 2]); }
    }
  }
  cvOff[S] = cvo;
  const NV = LX.length, NE = LE_a.length;
  const LXa = Float64Array.from(LX), LYa = Float64Array.from(LY);
  const LE_aa = Int32Array.from(LE_a), LE_ba = Int32Array.from(LE_b), LE_c0a = Int32Array.from(LE_c0), LE_c1a = Int32Array.from(LE_c1);
  const vOff = new Uint32Array(NV + 1);
  for (let e = 0; e < NE; e++) { vOff[LE_aa[e] + 1]++; vOff[LE_ba[e] + 1]++; }
  for (let v = 0; v < NV; v++) vOff[v + 1] += vOff[v];
  const vAdj = new Uint32Array(NE * 2), vAdjE = new Uint32Array(NE * 2), fill = vOff.slice(0, NV);
  for (let e = 0; e < NE; e++) { const a = LE_aa[e], b = LE_ba[e]; vAdj[fill[a]] = b; vAdjE[fill[a]++] = e; vAdj[fill[b]] = a; vAdjE[fill[b]++] = e; }
  const LElen = new Float64Array(NE);
  for (let e = 0; e < NE; e++) LElen[e] = Math.hypot(LXa[LE_aa[e]] - LXa[LE_ba[e]], LYa[LE_aa[e]] - LYa[LE_ba[e]]);
  lap('leadgraph');

  // ---------------------------------------------------------------- lead classes per polygon edge
  const leadClass = makeLeadClass({ N, cl, lot });

  // ---------------------------------------------------------------- colour
  const col = new Float32Array(S * 3);
  const opal = g.clusters.map((c) => c.kind === 'folder');   // your own notes are the white glass, each folder with a breath of its own colour
  // when an agent moves the blooms, each keeps the glass it was cut from
  localOut.glass = local?.glass || chooseGlass(opal.map((o, c) => ({ opal: o, x: cx[c], y: cy[c], r: clR[c] })));
  const clBase = localOut.glass.map((k, c) => (g.clusters[c]?.ownWork ? hexToRgb('#c89218') : hexToRgb(LIVE_GLASS[k])));
  for (let i = 0; i < N; i++) {
    const c = cl[i]; const hsl = rgbToHsl(clBase[c]);
    const lh = hash(lot[i] * 31 + 7), ch = hash(i * 13 + 5);
    hsl[0] = (hsl[0] + (lh - 0.5) * 0.08 + (ch - 0.5) * 0.025 + 1) % 1;
    hsl[1] = clamp01(hsl[1] + (lh - 0.5) * 0.18 + (ch - 0.5) * 0.08);
    const rad = Math.min(1, Math.hypot(x[i] - cx[c], y[i] - cy[c]) / Math.max(clR[c], 1));
    hsl[0] = (hsl[0] + (rad - 0.5) * 0.06 + 1) % 1;
    hsl[2] = Math.max(0.16, Math.min(0.54, hsl[2] + (lh - 0.5) * 0.12 + (ch - 0.5) * 0.1 + (rad - 0.5) * 0.12 + (isHead[i] ? -0.09 : 0) + (type[i] === 2 ? 0.03 : 0)));
    // yellows darken towards amber, as honey glass does, never towards olive
    if (hsl[0] > 0.085 && hsl[0] < 0.2) { hsl[0] -= Math.max(0, 0.5 - hsl[2]) * 0.16; hsl[2] = Math.max(hsl[2], 0.36); hsl[1] = Math.max(hsl[1], 0.75); }
    if (g.clusters[c]?.ownWork) { hsl[0] = 0.112 + (ch - 0.5) * 0.016; hsl[1] = 0.84; hsl[2] = Math.max(0.42, Math.min(0.56, 0.48 + (ch - 0.5) * 0.08)); }
    if (opal[c]) { hsl[1] = 0.62; hsl[2] = 0.82 + (ch - 0.5) * 0.08; }
    const rgb = toLin(hslToRgb(hsl));
    col[i * 3] = rgb[0]; col[i * 3 + 1] = rgb[1]; col[i * 3 + 2] = rgb[2];
  }
  for (let k = 0; k < V; k++) { const h = hash(k * 7 + 3); const s = N + k; col[s * 3] = 0.010 + h * 0.008; col[s * 3 + 1] = 0.030 + h * 0.014; col[s * 3 + 2] = 0.034 + h * 0.012; }

  // ---------------------------------------------------------------- relations: aggregates for far (bloom↔bloom) and mid (lot↔lot)
  const agg = (keyOf, minCount) => {
    const m = new Map();
    for (let e = 0; e < E; e++) {
      const k = keyOf(src[e], dst[e]); if (k === null) continue;
      let r = m.get(k); if (!r) { r = { a: k[0], b: k[1], n: 0, agent: 0, bridges: 0, kinds: new Uint16Array(KIND_NAMES.length) }; m.set(k, r); }
      r.n++; if (ep[e] >= 2) r.agent++; if (ek[e] === KIND.bridges) r.bridges++; r.kinds[ek[e]]++;
    }
    return [...m.values()].filter((r) => r.n >= minCount).sort((p, q) => q.n - p.n);
  };
  const cKeys = new Map(), lKeys = new Map();
  const bloomAgg = agg((a, b) => { const ca = cl[a], cb = cl[b]; if (ca === cb) return null; const k = ca < cb ? ca * 1000 + cb : cb * 1000 + ca; let r = cKeys.get(k); if (!r) { r = [Math.min(ca, cb), Math.max(ca, cb)]; cKeys.set(k, r); } return r; }, 1);
  const lotAgg = agg((a, b) => { const la = lot[a], lb = lot[b]; if (la === lb) return null; const k = la < lb ? la * 100000 + lb : lb * 100000 + la; let r = lKeys.get(k); if (!r) { r = [Math.min(la, lb), Math.max(la, lb)]; lKeys.set(k, r); } return r; }, 1);

  // ---------------------------------------------------------------- what adjacency means here, counted
  let sharedRelated = 0, neighbourPairs = 0, relShare = 0;
  {
    const pairSet = new Set();
    for (let e = 0; e < NE; e++) { const a = LE_c0[e], b = LE_c1[e]; if (a < 0 || b < 0 || a >= N || b >= N) continue; neighbourPairs++; pairSet.add(a < b ? a * 65536 + b : b * 65536 + a); }
    const relSet = new Set();
    for (let e = 0; e < E; e++) { const a = src[e], b = dst[e]; const k = a < b ? a * 65536 + b : b * 65536 + a; if (relSet.has(k)) continue; relSet.add(k); if (pairSet.has(k)) relShare++; }
    for (const k of pairSet) if (relSet.has(k)) sharedRelated++;
    var adjacency = { neighbourPairs, relatedNeighbours: sharedRelated, relations: relSet.size, relationsAdjacent: relShare };
  }
  lap('aggregates');

  // when each record entered the archive, as a fraction of a year (real records by their date; generated ones spread across their year)
  // A pane needs a third of a year to be lit through (render.js): each has that before its year is out.
  const yearF = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    let f = hash(i * 3 + 1) * 0.98;
    const ref = g.nodes[i].ref; if (ref) { const d = A.dateOf(ref); if (d && +d.slice(0, 4) === year[i]) { const day = ((d.slice(5, 7) - 1) * 30.5 + +d.slice(8, 10)) / 366; if (day > 0) f = day; } }
    yearF[i] = year[i] > LAST_YEAR ? LAST_YEAR + 0.64 : year[i] + 0.64 * f; // what has a date still to come lies at the end of this year
  }
  const world = {
    yearF, opal,
    g, t, N, E, C, L, V, S, src, dst, ek, ep, econf, type, cl, prov, deg, year, real, off, adj, adjE,
    lot, lotHead, lotCluster, lotMembers, mainLot, motifNode, isHead,
    area, rr, SX, SY, SW, polys, cellVerts, cvOff, cvData, cvNb, cellArea, incX, incY, incR, col,
    LX: LXa, LY: LYa, NV, NE, LE_a: LE_aa, LE_b: LE_ba, LE_c0: LE_c0a, LE_c1: LE_c1a, LElen, vOff, vAdj, vAdjE,
    bounds: [bx0, by0, bx1, by1], meanR, cx, cy, clR, lotX, lotY, lotR,
    bloomAgg, lotAgg, adjacency, leadClass, siteGrid, timings: T, local: localOut, HW, HH,
  };
  world.windowArea = (bx1 - bx0) * (by1 - by0);
  return world;
}

// Sutherland–Hodgman against one half-plane a·p ≤ b. poly = [x, y, label, …]; label = neighbour across the edge starting at that vertex.
function clipPoly(poly, ax, ay, b, lab) {
  const out = []; const m = poly.length / 3;
  for (let k = 0; k < m; k++) {
    const k2 = (k + 1) % m;
    const px = poly[k * 3], py = poly[k * 3 + 1], pl = poly[k * 3 + 2], qx = poly[k2 * 3], qy = poly[k2 * 3 + 1];
    const fp = ax * px + ay * py - b, fq = ax * qx + ay * qy - b;
    if (fp <= 0) {
      out.push(px, py, fq <= 0 ? pl : pl);
      if (fq > 0) { const s = fp / (fp - fq); out.push(px + (qx - px) * s, py + (qy - py) * s, lab); }
    } else if (fq <= 0) {
      const s = fp / (fp - fq); out.push(px + (qx - px) * s, py + (qy - py) * s, pl);
    }
  }
  return out.length >= 9 ? out : [];
}

// ------------------------------------------------------------------------------------------------
// Picking: the cell under a world point is the site of least power distance. Returns site index (≥ N is plain glass).
export function pickSite(W, px, py) {
  const G = W.siteGrid; const gx = Math.floor((px - G.x0) * G.inv), gy = Math.floor((py - G.y0) * G.inv);
  const reach = Math.ceil(G.rmax * G.inv) + 1;
  let best = -1, bd = Infinity;
  for (let yy = Math.max(0, gy - reach); yy <= Math.min(G.gh - 1, gy + reach); yy++) for (let xx = Math.max(0, gx - reach); xx <= Math.min(G.gw - 1, gx + reach); xx++)
    for (let s = G.head[xx + G.gw * yy]; s >= 0; s = G.next[s]) { const d = (px - W.SX[s]) ** 2 + (py - W.SY[s]) ** 2 - W.SW[s]; if (d < bd) { bd = d; best = s; } }
  return best;
}

// ------------------------------------------------------------------------------------------------
// Routing along the leading: multi-source Dijkstra on the lead network from one cell's rim to the rims of target cells.
// Returns Map(targetCell → [vertex ids from source rim to target rim]).
export function routeFrom(W, sourceCell, targets, opts = {}) {
  const NV = W.NV;
  if (!W._dist) { W._dist = new Float64Array(NV); W._prev = new Int32Array(NV); W._heapV = new Int32Array(NV * 4); W._heapD = new Float64Array(NV * 4); W._owner = new Int32Array(NV).fill(-1); W._stamp = new Int32Array(NV); W._st = 0; }
  const dist = W._dist, prev = W._prev, stamp = W._stamp; const st = ++W._st;
  // mark target rims
  const owner = W._owner; const touched = [];
  const remaining = new Set();
  const cvOff = W.cvOff, cvData = W.cvData;
  const eachVert = (cell, fn) => {
    if (cvOff && cvData) { for (let k = cvOff[cell], k1 = cvOff[cell + 1]; k < k1; k++) fn(cvData[k]); }
    else { const vs = W.cellVerts[cell]; for (let k = 0; k < vs.length; k++) fn(vs[k]); }
  };
  const hasVert = (cell, v) => {
    if (cvOff && cvData) { for (let k = cvOff[cell], k1 = cvOff[cell + 1]; k < k1; k++) if (cvData[k] === v) return true; return false; }
    const vs = W.cellVerts[cell]; for (let k = 0; k < vs.length; k++) if (vs[k] === v) return true; return false;
  };
  for (const c of targets) { if (c === sourceCell) continue; remaining.add(c); eachVert(c, (v) => { if (owner[v] === -1) { owner[v] = c; touched.push(v); } else if (owner[v] >= 0 && owner[v] !== c) { owner[v] = -2 - owner[v]; } }); }
  // shared rim vertices (touching two targets) are resolved below by checking every target cell of that vertex
  const hv = W._heapV, hd = W._heapD; let hn = 0;
  const push = (v, d) => { let i = hn++; while (i > 0) { const p = (i - 1) >> 1; if (hd[p] <= d) break; hv[i] = hv[p]; hd[i] = hd[p]; i = p; } hv[i] = v; hd[i] = d; };
  const pop = () => { const v = hv[0]; const d = hd[0]; hn--; if (hn > 0) { const lv = hv[hn], ld = hd[hn]; let i = 0; for (;;) { let c = 2 * i + 1; if (c >= hn) break; if (c + 1 < hn && hd[c + 1] < hd[c]) c++; if (hd[c] >= ld) break; hv[i] = hv[c]; hd[i] = hd[c]; i = c; } hv[i] = lv; hd[i] = ld; } return [v, d]; };
  eachVert(sourceCell, (v) => { stamp[v] = st; dist[v] = 0; prev[v] = -1; push(v, 0); });
  const result = new Map();
  const penal = opts.penalty || null;
  while (hn > 0 && remaining.size) {
    if (hn >= hv.length - 8) break;
    const [v, d] = pop();
    if (d > dist[v]) continue;
    const o = owner[v];
    if (o !== -1) {
      const cands = o >= 0 ? [o] : [-2 - o];
      // a vertex may belong to several targets: check rims directly for the remaining ones
      for (const c of remaining) { if (cands.includes(c)) continue; if (hasVert(c, v)) cands.push(c); }
      for (const c of cands) if (remaining.has(c)) {
        const path = []; let u = v; while (u >= 0) { path.push(u); u = prev[u]; }
        path.reverse(); result.set(c, path); remaining.delete(c);
      }
      if (!remaining.size) break;
    }
    for (let k = W.vOff[v]; k < W.vOff[v + 1]; k++) {
      const u = W.vAdj[k], e = W.vAdjE[k];
      let w = W.LElen[e]; if (penal) w *= penal(e);
      const nd = d + w;
      if (stamp[u] !== st || nd < dist[u]) { stamp[u] = st; dist[u] = nd; prev[u] = v; push(u, nd); }
    }
  }
  for (const v of touched) owner[v] = -1;
  for (const c of targets) eachVert(c, (v) => { owner[v] = -1; });
  return result;
}

// Collision relaxation on true radii over a subset of cells (uniform grid), with an optional extra force.
function relaxCells(ids, x, y, rr, area, iters, extra, tick) {
  const M = ids.length; if (!M) return;
  const idx = new Int32Array(x.length).fill(-1); ids.forEach((i, k) => { idx[i] = k; });
  let mean = 0; for (const i of ids) mean += rr[i]; mean /= M;
  const cell = mean * 2.2 + 1e-3, inv = 1 / cell;
  const fx = new Float64Array(M), fy = new Float64Array(M), next = new Int32Array(M);
  for (let it = 0; it < iters; it++) {
    const alpha = 1 - it / iters;
    let minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity;
    for (const i of ids) { if (x[i] < minx) minx = x[i]; if (x[i] > maxx) maxx = x[i]; if (y[i] < miny) miny = y[i]; if (y[i] > maxy) maxy = y[i]; }
    const gw = Math.floor((maxx - minx) * inv) + 1, gh = Math.floor((maxy - miny) * inv) + 1;
    const head = new Int32Array(gw * gh).fill(-1);
    for (let k = 0; k < M; k++) { const i = ids[k]; const ci = Math.floor((x[i] - minx) * inv) + gw * Math.floor((y[i] - miny) * inv); next[k] = head[ci]; head[ci] = k; }
    fx.fill(0); fy.fill(0);
    for (let k = 0; k < M; k++) {
      const i = ids[k];
      const gx = Math.floor((x[i] - minx) * inv), gy = Math.floor((y[i] - miny) * inv);
      const ri = rr[i], rc = Math.ceil(2 * ri / cell);   // the larger of two looks for the smaller
      for (let yy = Math.max(0, gy - rc); yy <= Math.min(gh - 1, gy + rc); yy++) for (let xx = Math.max(0, gx - rc); xx <= Math.min(gw - 1, gx + rc); xx++) {
        for (let q = head[xx + gw * yy]; q >= 0; q = next[q]) {
          const j = ids[q];
          if (rr[j] > ri || (rr[j] === ri && q <= k)) continue;
          const dx = x[j] - x[i], dy = y[j] - y[i]; const min = rr[i] + rr[j];
          const d2 = dx * dx + dy * dy; if (d2 >= min * min) continue;
          let d = Math.sqrt(d2); let ux = dx / (d || 1), uy = dy / (d || 1); if (d < 1e-6) { ux = Math.cos(k + q); uy = Math.sin(k + q); d = 0; }
          const push = (min - d) * 0.5;
          const wi = area[j] / (area[i] + area[j]), wj = 1 - wi;
          fx[k] -= ux * push * wi; fy[k] -= uy * push * wi; fx[q] += ux * push * wj; fy[q] += uy * push * wj;
        }
      }
    }
    if (extra) extra(it, alpha, fx, fy, idx);
    for (let k = 0; k < M; k++) { const i = ids[k]; x[i] += fx[k]; y[i] += fy[k]; }
    if (tick) tick(it);
  }
}

// Lead class of the edge between cell i and its neighbour j (-1 = the window's frame). Kept separate so a world
// built in a worker can be given it back on the main thread.
export function makeLeadClass({ N, cl, lot }) {
  return (i, j) => {
    if (j < 0) return LEAD.frame;
    const vi = i >= N, vj = j >= N;
    if (vi && vj) return LEAD.plain;
    if (vi || vj) return LEAD.bloom;
    if (cl[i] !== cl[j]) return LEAD.bloom;
    if (lot[i] !== lot[j]) return LEAD.lot;
    return LEAD.came;
  };
}

// Pre-pack GPU textures and vertex buffer on the worker so the main thread never hitches on re-leading.
export function packGpuBuffers(W, TEXW = 2048) {
  const S = W.S;
  let EC = 0; for (let i = 0; i < S; i++) EC += W.polys[i].length / 3;
  const eRows = Math.ceil(EC / TEXW) + 1;
  const eData = new Float32Array(TEXW * eRows * 4);
  const cRows = Math.ceil(S * 4 / TEXW) + 1;
  const cData = new Float32Array(TEXW * cRows * 4);
  let triCount = 0; for (let i = 0; i < S; i++) { const m = W.polys[i].length / 3; if (m >= 3) triCount += m; }
  const vb = new Float32Array(triCount * 3 * 3);
  let eo = 0, vo = 0;
  for (let i = 0; i < S; i++) {
    const p = W.polys[i]; const m = p.length / 3;
    const isRec = i < W.N;
    for (let k = 0; k < m; k++) {
      const q = (eo + k) * 4;
      eData[q] = p[k * 3]; eData[q + 1] = p[k * 3 + 1]; eData[q + 2] = W.leadClass(i, p[k * 3 + 2]); eData[q + 3] = p[k * 3 + 2];
    }
    const c = i * 16;
    cData[c] = eo; cData[c + 1] = m; cData[c + 2] = W.incX[i]; cData[c + 3] = W.incY[i];
    cData[c + 4] = W.col[i * 3]; cData[c + 5] = W.col[i * 3 + 1]; cData[c + 6] = W.col[i * 3 + 2]; cData[c + 7] = W.incR[i];
    cData[c + 8] = isRec ? W.prov[i] : 5; cData[c + 9] = isRec ? W.type[i] : -1; cData[c + 10] = isRec ? W.real[i] : 0; cData[c + 11] = isRec ? W.yearF[i] : 0;
    cData[c + 12] = isRec ? W.cl[i] : -1; cData[c + 13] = isRec ? W.lot[i] : -1; cData[c + 14] = isRec ? (W.isHead[i] ? 1 : 0) + (W.opal && W.opal[W.cl[i]] ? 2 : 0) : 0; cData[c + 15] = ((i * 2654435761) >>> 0) / 4294967296;
    if (m >= 3) {
      const ix = W.incX[i], iy = W.incY[i];
      for (let k = 0; k < m; k++) {
        const k2 = (k + 1) % m;
        vb[vo++] = ix; vb[vo++] = iy; vb[vo++] = i;
        vb[vo++] = p[k * 3]; vb[vo++] = p[k * 3 + 1]; vb[vo++] = i;
        vb[vo++] = p[k2 * 3]; vb[vo++] = p[k2 * 3 + 1]; vb[vo++] = i;
      }
    }
    eo += m;
  }
  return { eData, eRows, cData, cRows, vb, triCount };
}

// Pre-compute top-22 bloom-to-bloom seam routes off the main thread.
export function computeBloomRoutes(W) {
  const top = W.bloomAgg.slice(0, 22);
  const bySrc = new Map();
  for (const r of top) (bySrc.get(r.a) || bySrc.set(r.a, []).get(r.a)).push(r);
  const out = [];
  for (const [a, rs] of bySrc) {
    const from = W.motifNode[a];
    if (from < 0) continue;
    const targets = rs.map((r) => W.motifNode[r.b]).filter((x) => x >= 0);
    if (!targets.length) continue;
    const routes = routeFrom(W, from, targets, {
      penalty: (e) => {
        const p = W.LE_c0[e], q = W.LE_c1[e];
        if (q < 0) return 6.0;
        if (p >= W.N || q < 0 || q >= W.N) return 0.75;
        return (W.cl[p] === a && W.cl[q] === a) ? 1 : 2.6;
      },
    });
    for (const r of rs) {
      const p = routes.get(W.motifNode[r.b]);
      if (p) out.push([r.a, r.b, Int32Array.from(p)]);
    }
  }
  return out;
}
