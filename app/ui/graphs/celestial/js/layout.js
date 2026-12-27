// layout.js — the celestial sphere of the archive.
// Places every node of ALEXANDRIA.makeGraph on a unit sphere (equatorial frame, +z = north celestial pole):
//   - the largest constellation is centred on the pole;
//   - the others ride the ecliptic (tilted 23.44°) in chronological order;
//   - inside a constellation, positions come from a community-seeded force layout (dossier §2a),
//     mapped onto the sphere by the exponential map at the constellation's centre.
// Also derives: magnitudes, Bayer letters, constellation lines (a subset of REAL edges) and the
// skeleton fields from which the engraved figures are drawn.

export const EPS = 23.44 * Math.PI / 180;
const DEG = Math.PI / 180;
const GA = Math.PI * (3 - Math.sqrt(5));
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

// ---------------------------------------------------------------- community-seeded layout (§2a)
function communityLayout(g, opts = {}) {
  const { N, E, comm, src, dst, degree } = g;
  if (N === 0) return { x: new Float32Array(0), y: new Float32Array(0), cx: new Float32Array(0), cy: new Float32Array(0), cr: new Float32Array(0), size: new Uint32Array(0), C: 0 };
  const spacing = opts.spacing ?? 9, iters = opts.iters ?? 40;
  let C = 0; for (let i = 0; i < N; i++) if (comm[i] >= C) C = comm[i] + 1;
  const size = new Uint32Array(C); for (let i = 0; i < N; i++) size[comm[i]]++;
  const cr = new Float32Array(C);
  for (let c = 0; c < C; c++) cr[c] = spacing * Math.sqrt(size[c] / Math.PI) * 1.15 + spacing;
  // centres far apart: we only need each cluster's own interior, so lay clusters on a wide line
  const cx = new Float32Array(C), cy = new Float32Array(C);
  let acc = 0; for (let c = 0; c < C; c++) { acc += cr[c] * 3; cx[c] = acc; cy[c] = 0; acc += cr[c] * 3; }
  const x = new Float32Array(N), y = new Float32Array(N);
  // hubs are scattered through their constellation rather than heaped at its centre, so that the
  // brightest stars spread over the figure as they do in a real sky (the relaxation then gathers
  // each hub's own neighbours about it)
  const hsh = (i) => { let x = Math.imul(i ^ 0x2545f491, 0x9e3779b1); x ^= x >>> 15; x = Math.imul(x, 0x85ebca6b); x ^= x >>> 13; return (x >>> 0) / 4294967296; };
  const byDeg = Array.from({ length: N }, (_, i) => i).sort((a, b) => hsh(a) - hsh(b));
  const seen = new Uint32Array(C);
  for (const i of byDeg) {
    const c = comm[i], k = seen[c]++;
    const r = (cr[c] - spacing) * Math.sqrt((k + 0.5) / Math.max(1, size[c])), t = k * GA + c;
    x[i] = cx[c] + r * Math.cos(t); y[i] = cy[c] + r * Math.sin(t);
  }
  // anchor each constellation's hubs on a spread phyllotaxis, strongest nearest the middle; every
  // other star starts beside the hubs it is related to and the relaxation settles it there
  const off = new Uint32Array(N + 1);
  for (let e = 0; e < E; e++) { off[src[e] + 1]++; off[dst[e] + 1]++; }
  for (let i = 0; i < N; i++) off[i + 1] += off[i];
  const adj = new Uint32Array(off[N]), fill = off.slice(0, N);
  for (let e = 0; e < E; e++) { adj[fill[src[e]]++] = dst[e]; adj[fill[dst[e]]++] = src[e]; }
  const fixed = new Uint8Array(N), isHub = new Uint8Array(N);
  const members = Array.from({ length: C }, () => []);
  for (let i = 0; i < N; i++) members[comm[i]].push(i);
  for (let c = 0; c < C; c++) {
    const m = members[c].slice().sort((a, b) => degree[b] - degree[a]);
    const K = Math.max(4, Math.min(26, Math.round(Math.sqrt(m.length) * 0.8)));
    const R = (cr[c] - spacing) * 0.8;
    for (let k = 0; k < Math.min(K, m.length); k++) {
      const i = m[k], r = R * Math.sqrt((k + 0.7) / K), t = k * GA + c * 1.7 + (hsh(i) - 0.5) * 0.6;
      x[i] = cx[c] + r * Math.cos(t); y[i] = cy[c] + r * Math.sin(t); fixed[i] = 1; isHub[i] = 1;
    }
  }
  for (let i = 0; i < N; i++) {
    if (isHub[i]) continue;
    let sx = 0, sy = 0, k = 0;
    for (let j = off[i]; j < off[i + 1]; j++) { const h = adj[j]; if (isHub[h] && comm[h] === comm[i]) { sx += x[h]; sy += y[h]; k++; } }
    if (k) { const a = hsh(i * 7 + 1) * 6.2832, r = spacing * (1.5 + 3 * hsh(i * 13 + 5)); x[i] = sx / k + r * Math.cos(a); y[i] = sy / k + r * Math.sin(a); }
  }
  relax(x, y, g, { iters, cell: spacing * 1.6, cx, cy, ideal: spacing * 2.2, gravity: opts.gravity ?? 0.02, fixed });
  return { x, y, cx, cy, cr, size, C };
}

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
    for (let i = 0; i < N; i++) {
      const ci = Math.floor((x[i] - minx) * inv) + gw * Math.floor((y[i] - miny) * inv);
      next[i] = head[ci]; head[ci] = i;
    }
    fx.fill(0); fy.fill(0);
    for (let i = 0; i < N; i++) {
      const gx = Math.floor((x[i] - minx) * inv), gy = Math.floor((y[i] - miny) * inv);
      for (let oy = -1; oy <= 1; oy++) {
        const yy = gy + oy; if (yy < 0 || yy >= gh) continue;
        for (let ox = -1; ox <= 1; ox++) {
          const xx = gx + ox; if (xx < 0 || xx >= gw) continue;
          for (let j = head[xx + gw * yy]; j >= 0; j = next[j]) {
            if (j <= i) continue;
            let dx = x[j] - x[i], dy = y[j] - y[i]; const d2 = dx * dx + dy * dy;
            if (d2 >= cell2) continue;
            if (d2 < 1e-6) { dx = (i % 7) - 3 + 0.5; dy = (j % 5) - 2 + 0.5; }
            const d = Math.sqrt(dx * dx + dy * dy), f = 0.5 * (1 - d / cell) * cell / d;
            fx[i] -= dx * f; fy[i] -= dy * f; fx[j] += dx * f; fy[j] += dy * f;
          }
        }
      }
    }
    for (let e = 0; e < E; e++) {
      const a = src[e], b = dst[e];
      if (comm[a] !== comm[b]) continue;                      // clusters are placed on the sphere separately
      const dx = x[b] - x[a], dy = y[b] - y[a];
      const d = Math.sqrt(dx * dx + dy * dy) + 1e-6;
      const f = 0.06 * (d - o.ideal) / d;
      fx[a] += dx * f; fy[a] += dy * f; fx[b] -= dx * f; fy[b] -= dy * f;
    }
    for (let i = 0; i < N; i++) {
      const c = comm[i];
      if (o.fixed && o.fixed[i]) continue;
      let sx = fx[i] + (o.cx[c] - x[i]) * o.gravity, sy = fy[i] + (o.cy[c] - y[i]) * o.gravity;
      const s = Math.sqrt(sx * sx + sy * sy);
      if (s > maxStep) { sx *= maxStep / s; sy *= maxStep / s; }
      x[i] += sx; y[i] += sy;
    }
  }
}

// ---------------------------------------------------------------- small vector helpers
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const eclToEq = (v) => [v[0], v[1] * Math.cos(EPS) - v[2] * Math.sin(EPS), v[1] * Math.sin(EPS) + v[2] * Math.cos(EPS)];
export const eqToEcl = (v) => [v[0], v[1] * Math.cos(EPS) + v[2] * Math.sin(EPS), -v[1] * Math.sin(EPS) + v[2] * Math.cos(EPS)];
const fromLB = (l, b) => [Math.cos(b) * Math.cos(l), Math.cos(b) * Math.sin(l), Math.sin(b)];

function expMap(c, e1, e2, u, v) {          // tangent offset (u, v) radians at centre c → unit vector
  const tx = e1[0] * u + e2[0] * v, ty = e1[1] * u + e2[1] * v, tz = e1[2] * u + e2[2] * v;
  const a = Math.hypot(tx, ty, tz);
  if (a < 1e-9) return [c[0], c[1], c[2]];
  const s = Math.sin(a) / a, k = Math.cos(a);
  return [c[0] * k + tx * s, c[1] * k + ty * s, c[2] * k + tz * s];
}

// ---------------------------------------------------------------- the sky
export function buildSky(A, N, seed) {
  const t0 = performance.now();
  const g = A.makeGraph({ nodes: N, seed });
  const T = A.graphToTyped(g);
  const n = g.nodes.length, E = T.edges.length / 2, C = g.clusters.length;
  if (n === 0 || C === 0) {
    const figW = FIG_COLS * FIG_RES, figH = FIG_RES;
    return {
      g, T, n: 0, E: 0, C: 0,
      src: new Uint32Array(0), dst: new Uint32Array(0), comm: new Uint16Array(0),
      pos: new Float32Array(0), mag: new Uint8Array(0), bayer: new Int8Array(0),
      edgeFlags: new Uint8Array(0), conLines: [], rho: new Float32Array(0),
      centre: [], e1s: [], e2s: [], since: [],
      pole: -1, members: [], brightest: [],
      fig: { data: new Float32Array(figW * figH), W: figW, H: figH, rows: 1, caps: [] },
      affinity: [], abbr: [], lx: new Float32Array(0), ly: new Float32Array(0), shape: [],
      ms: performance.now() - t0,
    };
  }
  const src = new Uint32Array(E), dst = new Uint32Array(E);
  for (let e = 0; e < E; e++) { src[e] = T.edges[2 * e]; dst[e] = T.edges[2 * e + 1]; }
  const comm = new Uint16Array(n); for (let i = 0; i < n; i++) comm[i] = T.nodeCluster[i];
  const degree = T.nodeDegree;
  const lay = communityLayout({ N: n, E, comm, src, dst, degree }, { spacing: 9, iters: 60, gravity: 0.008 });
  const size = lay.size;
  const rnd = mulberry32(seed * 7919 + 17);

  // ---- angular radii: the person's own work takes the pole when present; only without own work does the largest book take it.
  let P = g.clusters.findIndex((cl) => cl && cl.ownWork === 1);
  if (P < 0) P = g.clusters.findIndex((cl) => cl && cl.ownWork);
  if (P < 0) {
    P = 0;
    for (let c = 1; c < C; c++) if (size[c] > size[P]) P = c;
  }
  const hasOwnPole = Boolean(g.clusters[P] && g.clusters[P].ownWork);
  const nonPoleSizes = [];
  for (let c = 0; c < C; c++) if (c !== P) nonPoleSizes.push(size[c]);
  nonPoleSizes.sort((a, b) => a - b);
  const refSize = hasOwnPole
    ? Math.max(12, nonPoleSizes[Math.floor(nonPoleSizes.length * 0.65)] || size[P] || 12)
    : Math.max(1, size[P]);

  // Direct ties to own work: books/regions tied to your writing stand nearer the pole.
  const ownTie = new Float32Array(C);
  if (hasOwnPole) {
    for (let e = 0; e < E; e++) {
      const ca = comm[src[e]], cb = comm[dst[e]];
      if (ca === cb) continue;
      if (g.clusters[ca]?.ownWork && !g.clusters[cb]?.ownWork) ownTie[cb] += T.edgeKind[e] === 4 ? 3 : 1;
      else if (g.clusters[cb]?.ownWork && !g.clusters[ca]?.ownWork) ownTie[ca] += T.edgeKind[e] === 4 ? 3 : 1;
    }
  }

  const rho = new Float32Array(C);
  if (C === 1) {
    rho[0] = 58 * DEG;
  } else if (C === 2) {
    const rhoP = 30 * DEG;
    rho[P] = rhoP;
    for (let c = 0; c < C; c++) if (c !== P) {
      const ratio = Math.max(1, size[c]) / refSize;
      rho[c] = Math.max(17 * DEG, Math.min(28 * DEG, rhoP * Math.pow(ratio, 0.25)));
    }
  } else {
    const few = C <= 7, rhoP = (few ? 33 : C <= 12 ? 25.5 : 24) * DEG;
    rho[P] = rhoP;
    let sumD = 0;
    for (let c = 0; c < C; c++) if (c !== P) {
      const ratio = Math.max(1, size[c]) / refSize;
      const ownBoost = g.clusters[c]?.ownWork ? 1.18 : 1;
      rho[c] = Math.max((few ? 13 : 11) * DEG, Math.min((few ? 30 : 21) * DEG, rhoP * (0.34 + 0.50 * Math.pow(ratio, 0.28)) * ownBoost));
      sumD += 2 * rho[c] + 4 * DEG;
    }
    if (sumD > 390 * DEG) {
      const kScale = (390 * DEG) / sumD;
      for (let c = 0; c < C; c++) if (c !== P) rho[c] = Math.max(9.5 * DEG, rho[c] * kScale);
    }
  }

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

  // ---- whole-disc balanced placement around the pole: keep chronological order around the circle while
  // using the entire equatorial disc (never bunching on one side or crushing southern figures into splinters).
  const band = []; for (let c = 0; c < C; c++) if (c !== P) band.push(c);
  band.sort((a, b) => since[a] - since[b] || size[b] - size[a]);
  let totD = 0; for (const c of band) totD += 2 * rho[c] + 5 * DEG;
  const ra0 = new Float32Array(C), dec0 = new Float32Array(C), cen = new Array(C);
  const fromRaDec = (ra, dec) => [Math.cos(dec) * Math.cos(ra), Math.cos(dec) * Math.sin(ra), Math.sin(dec)];
  let cum = 0;
  band.forEach((c, k) => {
    const d = 2 * rho[c] + 5 * DEG;
    ra0[c] = band.length === 1 ? 0.65 : (2 * Math.PI * (cum + d / 2) / Math.max(1e-6, totD) + 0.35);
    cum += d;
    // Place own-work secondary clusters and directly tied books on a nearer declination ring; alternate the rest cleanly across the disc.
    const isNear = Boolean(g.clusters[c]?.ownWork || ownTie[c] > 0);
    const targetDec = band.length <= 3
      ? 24 * DEG
      : isNear
        ? (34 + (k % 2 ? 4 : -2)) * DEG
        : ((k % 2 ? 24 : 8) + (rnd() - 0.5) * 6) * DEG;
    dec0[c] = targetDec;
    cen[c] = eqToEcl(fromRaDec(ra0[c], targetDec));
  });
  cen[P] = eqToEcl([0, 0, 1]);
  // relax on the sphere: caps must not overlap; angles stay near their chronological azimuth and target declination ring;
  // nothing sinks near the southern rim where projection compression would crush it.
  const decMin = C <= 14 ? -12 * DEG : -16 * DEG;
  const sepMul = 1.14;
  const sepPad = 4.0 * DEG;
  for (let it = 0; it < 900; it++) {
    const a = 1 - it / 900;
    for (let i = 0; i < C; i++) for (let j = i + 1; j < C; j++) {
      const ci = cen[i], cj = cen[j];
      const cth = Math.max(-1, Math.min(1, dot(ci, cj))), th = Math.acos(cth);
      const min = (rho[i] + rho[j]) * sepMul + sepPad;
      if (th >= min) continue;
      const push = (min - th) * 0.5;
      const ti = norm([cj[0] - ci[0] * cth, cj[1] - ci[1] * cth, cj[2] - ci[2] * cth]);
      const tj = norm([ci[0] - cj[0] * cth, ci[1] - cj[1] * cth, ci[2] - cj[2] * cth]);
      const wi = i === P ? 0 : (j === P ? 1 : size[j] / Math.max(1, size[i] + size[j]));
      const wj = j === P ? 0 : (i === P ? 1 : 1 - wi);
      if (wi) cen[i] = norm([ci[0] - ti[0] * push * 2 * wi, ci[1] - ti[1] * push * 2 * wi, ci[2] - ti[2] * push * 2 * wi]);
      if (wj) cen[j] = norm([cj[0] - tj[0] * push * 2 * wj, cj[1] - tj[1] * push * 2 * wj, cj[2] - tj[2] * push * 2 * wj]);
    }
    for (const c of band) {
      const eq = eclToEq(cen[c]);
      let ra = Math.atan2(eq[1], eq[0]), dec = Math.asin(Math.max(-1, Math.min(1, eq[2])));
      let dra = ra0[c] - ra; dra = Math.atan2(Math.sin(dra), Math.cos(dra));
      ra += dra * 0.018 * a;
      dec += (dec0[c] - dec) * 0.012 * a;
      if (dec - rho[c] < decMin) dec += (decMin - (dec - rho[c])) * 0.35;
      if (dec > 62 * DEG) dec -= (dec - 62 * DEG) * 0.35;
      cen[c] = eqToEcl(fromRaDec(ra, dec));
    }
  }

  // ---- equatorial centres + tangent bases (e1 along the ecliptic, e2 towards its north)
  const centre = [], e1s = [], e2s = [];
  for (let c = 0; c < C; c++) {
    const ce = eclToEq(cen[c]);
    let e1, e2;
    if (c === P) { e1 = [1, 0, 0]; e2 = [0, 1, 0]; }
    else {
      const l = Math.atan2(cen[c][1], cen[c][0]);
      const d = eclToEq([-Math.sin(l), Math.cos(l), 0]);
      e1 = norm([d[0] - ce[0] * dot(d, ce), d[1] - ce[1] * dot(d, ce), d[2] - ce[2] * dot(d, ce)]);
      e2 = cross(ce, e1);
    }
    centre.push(norm(ce)); e1s.push(e1); e2s.push(e2);
  }

  // ---- local coordinates: normalise each cluster to a unit disc, then give it a character
  const members = Array.from({ length: C }, () => []);
  for (let i = 0; i < n; i++) members[comm[i]].push(i);
  const lx = new Float32Array(n), ly = new Float32Array(n);
  const shape = [];
  for (let c = 0; c < C; c++) {
    const m = members[c];
    const r2 = mulberry32(seed * 131 + c * 977 + 3);
    const stretch = 1.06 + 0.28 * r2(), rot = r2() * Math.PI * 2;
    const ph1 = r2() * 6.28, ph2 = r2() * 6.28, f1 = 1.6 + r2() * 1.4, f2 = 1.4 + r2() * 1.6;
    shape.push({ stretch, rot });
    if (m.length === 0) continue;
    if (m.length === 1) { lx[m[0]] = 0; ly[m[0]] = 0; continue; }
    const ds = m.map((i) => Math.hypot(lay.x[i] - lay.cx[c], lay.y[i] - lay.cy[c])).sort((a, b) => a - b);
    const R = ds[Math.floor(ds.length * 0.97)] || 1;
    const sx = Math.sqrt(stretch), sy = 1 / Math.sqrt(stretch);
    const warp = m.length <= 6 ? 0.5 : 1.0;
    for (const i of m) {
      let x = (lay.x[i] - lay.cx[c]) / R, y = (lay.y[i] - lay.cy[c]) / R;
      const r = Math.hypot(x, y), k = r > 1e-6 ? Math.pow(r, 0.95) / r : 1;
      x *= k; y *= k;
      const cr = Math.cos(rot), sn = Math.sin(rot);
      let u = (x * cr - y * sn) * sx, v = (x * sn + y * cr) * sy;
      // low-frequency warp: irregular outlines, clumps and inner voids
      const wu = warp * (0.16 * Math.sin(f1 * v + ph1) + 0.07 * Math.sin(2.7 * u + 1.3 * v + ph2));
      const wv = warp * (0.16 * Math.sin(f2 * u + ph2) + 0.07 * Math.sin(2.3 * v - 1.1 * u + ph1));
      u += wu; v += wv;
      lx[i] = u; ly[i] = v;
    }
  }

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
  const brightest = [];
  for (let c = 0; c < C; c++) {
    const m = members[c].slice().sort((a, b) => T.nodeWeight[b] - T.nodeWeight[a] || degree[b] - degree[a]);
    m.slice(0, GREEK.length).forEach((i, k) => { bayer[i] = k; });
    if (m.length) {
      // Every real constellation's alpha star shines at mag 1 (works/pole) or at least mag 2
      if (g.nodes[m[0]].type === 'work' || c === P) mag[m[0]] = 1;
      else if (mag[m[0]] > 2) mag[m[0]] = 2;
    }
    brightest.push(m);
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

  // ---- engraved figures: a scalar field grown around each constellation's skeleton
  const fig = buildFigures({ C, n, comm, lx, ly, conLines, src, dst, degree, brightest, seed, size });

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
    pole: P, members, brightest, fig, affinity, abbr, lx, ly, shape, ms: performance.now() - t0,
  };
}

// ---------------------------------------------------------------- figures
// Each figure is a field F(u, v) in the constellation's own tangent plane (local units: the
// constellation's radius = 1). Capsules run along the constellation's skeleton, thicker where more of
// the tree hangs from them; every leaf grows a curling tendril, as the fins and tails of the beasts on
// old charts. The figure is decoration: it is drawn in a different ink and removed by D.
export const FIG_EXT = 1.55, FIG_RES = 176, FIG_COLS = 6;
function buildFigures({ C, n, comm, lx, ly, conLines, src, dst, degree, brightest, seed, size }) {
  const rows = Math.max(1, Math.ceil(C / FIG_COLS));
  const W = FIG_COLS * FIG_RES, H = rows * FIG_RES;
  const data = new Float32Array(W * H);
  const caps = [];
  for (let c = 0; c < C; c++) {
    const rnd = mulberry32(seed * 313 + c * 7717 + 5);
    const lines = conLines[c];
    const adj = new Map();
    const addA = (a, b) => { if (!adj.has(a)) adj.set(a, []); adj.get(a).push(b); };
    for (const e of lines) { addA(src[e], dst[e]); addA(dst[e], src[e]); }
    const root = brightest[c] && brightest[c].length ? brightest[c][0] : -1;
    if (root < 0) { caps.push([]); continue; }
    const list = [];                                        // capsules: [ax, ay, bx, by, r]
    // subtree masses from the root (BFS order then reverse accumulation)
    const order = [], par = new Map(); const seen = new Set();
    const starts = adj.has(root) ? [root] : [];
    for (const k of adj.keys()) if (!starts.includes(k)) starts.push(k);
    for (const s of starts) {
      if (seen.has(s)) continue;
      seen.add(s); par.set(s, -1); const q = [s];
      while (q.length) { const u = q.shift(); order.push(u); for (const v of adj.get(u) || []) if (!seen.has(v)) { seen.add(v); par.set(v, u); q.push(v); } }
    }
    const mass = new Map(); for (const u of order) mass.set(u, 1);
    for (let k = order.length - 1; k >= 0; k--) { const u = order[k], p = par.get(u); if (p >= 0) mass.set(p, mass.get(p) + mass.get(u)); }
    const total = Math.max(1, order.length);
    for (const u of order) {
      const p = par.get(u); if (p < 0) continue;
      const m = mass.get(u) / total;
      const r = 0.045 + 0.16 * Math.pow(m, 0.6);
      list.push([lx[p], ly[p], lx[u], ly[u], r]);
      // a leaf grows a tendril: continue outward, curling, tapering
      if ((adj.get(u) || []).length === 1 && rnd() < 0.55) {
        let dx = lx[u] - lx[p], dy = ly[u] - ly[p]; const dl = Math.hypot(dx, dy) || 1; dx /= dl; dy /= dl;
        let x = lx[u], y = ly[u], rr = r * 0.75;
        const curl = (rnd() < 0.5 ? -1 : 1) * (0.10 + 0.10 * rnd());
        const steps = 26 + Math.floor(rnd() * 22); const st = 0.02;
        for (let s = 0; s < steps; s++) {
          const ang = curl * (1 + s * 0.11);
          const ca = Math.cos(ang), sa = Math.sin(ang);
          const ndx = dx * ca - dy * sa, ndy = dx * sa + dy * ca; dx = ndx; dy = ndy;
          const nx = x + dx * st, ny = y + dy * st; const nr = rr * 0.945;
          list.push([x, y, nx, ny, Math.max(0.012, nr)]); x = nx; y = ny; rr = nr;
          if (Math.hypot(x, y) > FIG_EXT * 0.92) break;
        }
      }
    }
    if (!list.length) list.push([lx[root], ly[root], lx[root], ly[root], 0.22]);
    // a head at the brightest star
    list.push([lx[root], ly[root], lx[root], ly[root], 0.17 + 0.03 * Math.log10(Math.max(1, size[c]))]);
    caps.push(list);
    // rasterise
    const ox = (c % FIG_COLS) * FIG_RES, oy = Math.floor(c / FIG_COLS) * FIG_RES;
    const cell = 2 * FIG_EXT / FIG_RES;
    for (const [ax, ay, bx, by, r] of list) {
      const reach = r * 2.4;
      const x0 = Math.max(0, Math.floor((Math.min(ax, bx) - reach + FIG_EXT) / cell)), x1 = Math.min(FIG_RES - 1, Math.ceil((Math.max(ax, bx) + reach + FIG_EXT) / cell));
      const y0 = Math.max(0, Math.floor((Math.min(ay, by) - reach + FIG_EXT) / cell)), y1 = Math.min(FIG_RES - 1, Math.ceil((Math.max(ay, by) + reach + FIG_EXT) / cell));
      const vx = bx - ax, vy = by - ay, vv = vx * vx + vy * vy || 1e-9, ir2 = 1 / (r * r);
      for (let j = y0; j <= y1; j++) {
        const py = -FIG_EXT + (j + 0.5) * cell;
        for (let i = x0; i <= x1; i++) {
          const px = -FIG_EXT + (i + 0.5) * cell;
          let t = ((px - ax) * vx + (py - ay) * vy) / vv; t = t < 0 ? 0 : t > 1 ? 1 : t;
          const dx = px - ax - vx * t, dy = py - ay - vy * t;
          const d2 = (dx * dx + dy * dy) * ir2;
          if (d2 < 6) data[(oy + j) * W + ox + i] += Math.exp(-d2);
        }
      }
    }
    // soft window at the tile border
    for (let j = 0; j < FIG_RES; j++) for (let i = 0; i < FIG_RES; i++) {
      const u = (i + 0.5) / FIG_RES * 2 - 1, v = (j + 0.5) / FIG_RES * 2 - 1;
      const w = Math.max(0, Math.min(1, (1 - Math.max(Math.abs(u), Math.abs(v))) / 0.08));
      data[(oy + j) * W + ox + i] = Math.min(data[(oy + j) * W + ox + i], 2.5) * w;
    }
  }
  return { data, W, H, rows, caps };
}
