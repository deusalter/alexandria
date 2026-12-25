// layout.js — the celestial sphere of the archive.
// Places every node of ALEXANDRIA.makeGraph on a unit sphere:
//   - each constellation has its place on a plate that fills the window (plate.js), those of the oldest years to the left;
//   - it is a figure that its title asks for (engrave.js); its brightest stars stand where the figure has them, the first
//     in its heart, and every other near the one it is most related to, inside the figure or close beside it.
// Also derives: magnitudes, Bayer letters and constellation lines (a subset of REAL edges).
import { layOut, linesOf, stand, riverOf, LEAD, TALL } from './plate.js';
import { figuresFor, insides, anchors, EXT, ACROSS } from './engrave.js';

export const EPS = 23.44 * Math.PI / 180;
export const GREEK = 'αβγδεζηθικλμνξοπρστυφχψω';
export const TYPES = ['work', 'author', 'passage', 'note', 'memory', 'scene', 'character', 'motif', 'hypothesis', 'discovery'];
export const KINDS = ['contains', 'wrote', 'annotates', 'echoes', 'cites', 'recalls', 'drafts', 'inferred', 'bridges', 'links'];
export const PROVS = ['book', 'human', 'claude', 'codex', 'antigravity'];

export function mulberry32(a) {
  return function () {
    a |= 0; a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------- small vector helpers
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const hash01 = (i) => { let x = Math.imul((i | 0) ^ 0x2545f491, 0x9e3779b1); x ^= x >>> 15; x = Math.imul(x, 0x85ebca6b); x ^= x >>> 13; return (x >>> 0) / 4294967296; };
export const eclToEq = (v) => [v[0], v[1] * Math.cos(EPS) - v[2] * Math.sin(EPS), v[1] * Math.sin(EPS) + v[2] * Math.cos(EPS)];
export const eqToEcl = (v) => [v[0], v[1] * Math.cos(EPS) + v[2] * Math.sin(EPS), -v[1] * Math.sin(EPS) + v[2] * Math.cos(EPS)];
function expMap(c, e1, e2, u, v) {          // tangent offset (u, v) radians at centre c → unit vector
  const tx = e1[0] * u + e2[0] * v, ty = e1[1] * u + e2[1] * v, tz = e1[2] * u + e2[2] * v;
  const a = Math.hypot(tx, ty, tz);
  if (a < 1e-9) return [c[0], c[1], c[2]];
  const s = Math.sin(a) / a, k = Math.cos(a);
  return [c[0] * k + tx * s, c[1] * k + ty * s, c[2] * k + tz * s];
}

// ---------------------------------------------------------------- the sky
/** win: { w, h, us } the window it is laid out for; wide(): half the width of the river of your notes, or 0; measure: how wide a
    text is, written one point high; foot: what lies over the lower left corner. */
export function buildSky(A, N, seed, { win, wide = () => 0, measure, foot }) {
  const t0 = performance.now();
  const g = A.makeGraph({ nodes: N, seed });
  const T = A.graphToTyped(g);
  const n = g.nodes.length, E = T.edges.length / 2, C = g.clusters.length;
  const per = win.h / TALL, river = wide(), stream = riverOf(win.w, win.h, river || win.h * 0.05, per);
  if (n === 0 || C === 0) {
    return {
      g, T, n: 0, E: 0, C: 0,
      src: new Uint32Array(0), dst: new Uint32Array(0), comm: new Uint16Array(0),
      pos: new Float32Array(0), mag: new Uint8Array(0), bayer: new Int8Array(0),
      edgeFlags: new Uint8Array(0), conLines: [], rho: new Float32Array(0),
      centre: [], e1s: [], e2s: [], since: [],
      pole: -1, members: [], brightest: [],
      fig: { W: FIG_COLS * FIG_RES, H: FIG_RES, names: [], flips: [] }, name: [], river: stream, per,
      affinity: [], abbr: [], lx: new Float32Array(0), ly: new Float32Array(0), place: () => [], covered: () => false,
      ms: performance.now() - t0,
    };
  }
  const src = new Uint32Array(E), dst = new Uint32Array(E);
  for (let e = 0; e < E; e++) { src[e] = T.edges[2 * e]; dst[e] = T.edges[2 * e + 1]; }
  const comm = new Uint16Array(n); for (let i = 0; i < n; i++) comm[i] = T.nodeCluster[i];
  const degree = T.nodeDegree;
  const size = new Uint32Array(C); for (let i = 0; i < n; i++) size[comm[i]]++;
  let P = 0; for (let c = 1; c < C; c++) if (size[c] > size[P]) P = c;   // the largest

  // ---- motif / archive years
  const motifById = Object.fromEntries((A.motifs || []).map((m) => [m.id, m]));
  const clusterYear = new Array(C).fill(Infinity);
  for (let i = 0; i < n; i++) {
    const yr = g.nodes[i].year;
    if (Number.isFinite(yr) && yr < clusterYear[comm[i]]) clusterYear[comm[i]] = yr;
  }
  const fallbackYear = new Date().getFullYear();
  const since = g.clusters.map((cl, c) => {
    if (cl.motif && motifById[cl.motif] && motifById[cl.motif].since != null) return motifById[cl.motif].since;
    if (Number.isFinite(clusterYear[c])) return clusterYear[c];
    return fallbackYear;
  });

  // ---- their places on the plate: the oldest to the left
  const byYear = Array.from({ length: C }, (_, c) => c).sort((a, b) => since[a] - since[b] || size[b] - size[a] || a - b);
  const figs = figuresFor(g.clusters.map((cl) => cl.name), g.clusters.map((cl) => cl.id)), flips = figs.map((_, c) => hash01(c * 17 + 3) < 0.4), room = insides(figs);
  const tilts = g.clusters.map((_, c) => (hash01(c * 31 + 7) - 0.5) * 0.3);   // none stands quite upright
  const of = g.clusters.map((cl, c) => {
    const a = Math.cos(tilts[c]), b = Math.sin(tilts[c]), side = flips[c] ? -1 : 1; let up = 0, down = 0, wide = 0;
    for (const [x, y] of room[figs[c]].list) { const h = side * x * b + y * a; up = Math.max(up, h); down = Math.max(down, -h); wide = Math.max(wide, Math.abs(side * x * a - y * b)); }
    return { weight: size[c], name: cl.name.toUpperCase(), up: up + 0.08, down: down + 0.05, side: wide + 0.06 };
  });
  const lay = { ...win, of, river, foot, measure }, plate = layOut({ ...lay, order: byYear });
  /** Where they stand when they come in this order: for each its centre, and what is right and up there. */
  const place = (order) => layOut({ ...lay, order, unit: plate.unit, own: plate.own }).at.map((p, c) => stand(p.x, p.y, per, tilts[c]));
  const rho = Float32Array.from(plate.at, (p) => p.r / per), stands = plate.at.map((p, c) => stand(p.x, p.y, per, tilts[c]));
  const centre = stands.map((v) => v[0]), e1s = stands.map((v) => v[1]), e2s = stands.map((v) => v[2]);
  const name = plate.at.map((p) => ({ size: p.size, wide: p.wide, foot: p.foot }));

  // ---- the figures, and the stars on them
  const members = Array.from({ length: C }, () => []);
  for (let i = 0; i < n; i++) members[comm[i]].push(i);
  const brightest = members.map((m) => m.slice().sort((a, b) => T.nodeWeight[b] - T.nodeWeight[a] || degree[b] - degree[a]));
  const lx = new Float32Array(n), ly = new Float32Array(n);
  for (let c = 0; c < C; c++) {
    const m = brightest[c], points = anchors(figs[c]), K = Math.min(points.length, m.length), inside = room[figs[c]].list, side = flips[c] ? -1 : 1;
    const head = new Map();   // the star with a place of its own that each of the others is nearest to by relation
    let edge = m.slice(0, K); edge.forEach((i, k) => { lx[i] = side * points[k][0] / 100; ly[i] = -points[k][1] / 100; head.set(i, i); });
    for (let far = 0; far < 4 && edge.length; far++) { const next = []; for (const i of edge) for (let k = T.adjOffsets[i]; k < T.adjOffsets[i + 1]; k++) { const j = T.adjNeighbors[k]; if (comm[j] === c && !head.has(j)) { head.set(j, head.get(i)); next.push(j); } } edge = next; }
    const put = m.slice(0, K);
    for (let q = K; q < m.length; q++) {
      const i = m[q], h = head.get(i) ?? m[q % K]; let best = Infinity, bx = 0, by = 0;
      for (let t = 0; t < 7; t++) {
        const r = hash01(i * 11 + t * 7919), p = inside[Math.floor(r * inside.length)], out = hash01(i * 5 + 1) < 0.14 ? 1.16 + 0.3 * hash01(i * 3 + t) : 1;   // a few stand beside it
        const x = (side * p[0] + (hash01(i + t * 131) - 0.5) * 0.04) * out, y = (p[1] + (hash01(i * 7 + t * 17) - 0.5) * 0.04) * out;
        let near = 9; if (put.length < 160) for (const o of put) near = Math.min(near, Math.hypot(x - lx[o], y - ly[o]));
        const cost = Math.hypot(x - lx[h], y - ly[h]) + (near < 0.16 ? (0.16 - near) * 9 : 0); if (cost < best) { best = cost; bx = x; by = y; }
      }
      lx[i] = bx; ly[i] = by; put.push(i);
    }
  }

  /** Whether a figure or its name stands there: what is drawn under them stops at them. */
  const covered = (v) => {
    for (let c = 0; c < C; c++) {
      const near = dot(v, centre[c]), reach = rho[c] * 1.5 + 0.05; if (near < Math.cos(reach)) continue;
      const a = Math.acos(Math.min(1, near)), k = (a / (Math.sin(a) || 1)) / rho[c], x = dot(v, e1s[c]) * k, y = dot(v, e2s[c]) * k;
      if (room[figs[c]].holds((flips[c] ? -1 : 1) * x, y, 0.045)) return true;
      const p = plate.at[c], t = tilts[c], sx = Math.abs(x * Math.cos(t) - y * Math.sin(t)) * p.r, sy = -(x * Math.sin(t) + y * Math.cos(t)) * p.r - p.r * p.foot;
      if (sx < p.wide / 2 + 5 && sy > -2 && sy < p.size * (0.6 + LEAD * linesOf(of[c].name, p.size, p.wide + 1, measure).length)) return true;
    }
    return false;
  };

  // ---- node unit vectors
  const pos = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const c = comm[i];
    const p = expMap(centre[c], e1s[c], e2s[c], lx[i] * rho[c], ly[i] * rho[c]);
    pos[3 * i] = p[0]; pos[3 * i + 1] = p[1]; pos[3 * i + 2] = p[2];
  }

  // ---- magnitudes by global rank of weight (discrete classes, like an atlas)
  const rank = Array.from({ length: n }, (_, i) => i).sort((a, b) => T.nodeWeight[b] - T.nodeWeight[a] || degree[b] - degree[a]);
  const mag = new Uint8Array(n);
  const cuts = n < 2000 ? [0.015, 0.05, 0.14, 0.30, 0.58, 1.01] : [0.006, 0.022, 0.06, 0.16, 0.42, 1.01];
  rank.forEach((i, k) => { const f = k / n; let m = 0; while (f >= cuts[m]) m++; mag[i] = m + 1; });

  // ---- Bayer letters per constellation
  const bayer = new Int8Array(n).fill(-1);
  for (let c = 0; c < C; c++) {
    const m = brightest[c];
    m.slice(0, GREEK.length).forEach((i, k) => { bayer[i] = k; });
    if (m.length) {
      // Every real constellation's alpha star shines at mag 1 (works/pole) or at least mag 2
      if (g.nodes[m[0]].type === 'work' || c === P) mag[m[0]] = 1;
      else if (mag[m[0]] > 2) mag[m[0]] = 2;
    }
  }

  // ---- constellation lines: minimum-length spanning forest of asserted intra-cluster edges,
  //      pruned to the subtree that joins the constellation's brightest stars.
  const kind = T.edgeKind, conf = T.edgeConfidence;
  const elen = new Float32Array(E);
  for (let e = 0; e < E; e++) {
    const a = src[e], b = dst[e];
    elen[e] = Math.acos(Math.max(-1, Math.min(1, pos[3 * a] * pos[3 * b] + pos[3 * a + 1] * pos[3 * b + 1] + pos[3 * a + 2] * pos[3 * b + 2])));
  }
  const cand = [];
  for (let e = 0; e < E; e++) if (comm[src[e]] === comm[dst[e]] && conf[e] >= 1 && kind[e] !== 7 && kind[e] !== 8 && src[e] !== dst[e]) cand.push(e);
  cand.sort((a, b) => elen[a] - elen[b]);
  const parent = new Int32Array(n); for (let i = 0; i < n; i++) parent[i] = i;
  const find = (i) => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
  const tree = [];
  for (const e of cand) { const a = find(src[e]), b = find(dst[e]); if (a !== b) { parent[a] = b; tree.push(e); } }
  const tadj = Array.from({ length: n }, () => []);
  for (const e of tree) { tadj[src[e]].push(e); tadj[dst[e]].push(e); }
  const isKey = new Uint8Array(n);
  for (let c = 0; c < C; c++) {
    const K = Math.round(4 + 0.42 * Math.sqrt(size[c]));
    brightest[c].slice(0, K).forEach((i) => { isKey[i] = 1; });
  }
  const alive = new Uint8Array(E); for (const e of tree) alive[e] = 1;
  const tdeg = new Int32Array(n); for (const e of tree) { tdeg[src[e]]++; tdeg[dst[e]]++; }
  const stack = []; for (let i = 0; i < n; i++) if (tdeg[i] === 1 && !isKey[i]) stack.push(i);
  while (stack.length) {
    const i = stack.pop(); if (tdeg[i] !== 1 || isKey[i]) continue;
    for (const e of tadj[i]) if (alive[e]) {
      alive[e] = 0; tdeg[i]--; const j = src[e] === i ? dst[e] : src[e];
      tdeg[j]--; if (tdeg[j] === 1 && !isKey[j]) stack.push(j);
    }
  }
  const edgeFlags = new Uint8Array(E);
  const conLines = Array.from({ length: C }, () => []);
  for (const e of tree) if (alive[e]) { edgeFlags[e] |= 1; conLines[comm[src[e]]].push(e); }
  for (let e = 0; e < E; e++) { if (kind[e] === 8) edgeFlags[e] |= 2; else if (comm[src[e]] !== comm[dst[e]]) edgeFlags[e] |= 4; }

  const fig = { W: FIG_COLS * FIG_RES, H: Math.max(1, Math.ceil(C / FIG_COLS)) * FIG_RES, names: figs, flips };

  // ---- inter-constellation affinity (for the ambient tour)
  const affinity = Array.from({ length: C }, () => new Float32Array(C));
  for (let e = 0; e < E; e++) { const a = comm[src[e]], b = comm[dst[e]]; if (a !== b) { affinity[a][b] += kind[e] === 8 ? 6 : 1; affinity[b][a] += kind[e] === 8 ? 6 : 1; } }

  // ---- abbreviations (for Bayer designations: "α Sal")
  const used = new Set();
  const abbr = g.clusters.map((cl) => {
    const words = cl.name.replace(/[’']/g, '').split(/[\s,]+/).filter((w) => !/^(the|of|and|on|a)$/i.test(w));
    let s = (words[0] || cl.name).slice(0, 3);
    s = s[0].toUpperCase() + s.slice(1).toLowerCase();
    let k = 1; while (used.has(s) && words[k]) { s = (words[0][0].toUpperCase() + words[k].slice(0, 2).toLowerCase()); k++; }
    used.add(s); return s;
  });

  return {
    g, T, n, E, C, src, dst, comm, pos, mag, bayer, edgeFlags, conLines, rho, centre, e1s, e2s, since,
    pole: P, members, brightest, fig, name, river: stream, per, place, covered, affinity, abbr, lx, ly, ms: performance.now() - t0,
  };
}

// ---------------------------------------------------------------- figures
// The figures an agent draws lie in tiles like those of engrave.js, only coarser: FIG_EXT times as wide as the constellation.
export const FIG_EXT = EXT, FIG_RES = 176, FIG_COLS = ACROSS;
