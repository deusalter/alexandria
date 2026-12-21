// node design/research/_scratch/node-tests.mjs  — timings + numeric sanity checks for the dossier's pure-JS recipes.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
(0, eval)(fs.readFileSync(path.join(here, 'common.js'), 'utf8'));
const AX = globalThis.AX;

const t = (label, fn) => { const t0 = performance.now(); const r = fn(); console.log(label.padEnd(52), (performance.now() - t0).toFixed(1) + ' ms'); return r; };

// --- 2a community-seeded layout -----------------------------------------------------------------
for (const [N, E] of [[5000, 15000], [10000, 40000]]) {
  const g = t(`makeTestGraph ${N}/${E}`, () => AX.makeTestGraph(N, E));
  AX.communityLayout(g); // warm up JIT
  const L = t(`communityLayout ${N}/${E} (40 relax iters)`, () => AX.communityLayout(g));
  let bad = 0, minx = 1e9, maxx = -1e9; for (let i = 0; i < N; i++) { if (!isFinite(L.x[i]) || !isFinite(L.y[i])) bad++; minx = Math.min(minx, L.x[i]); maxx = Math.max(maxx, L.x[i]); }
  // mean nearest-neighbour distance via brute force sample
  let s = 0; for (let k = 0; k < 200; k++) { const i = (k * 37) % N; let best = 1e9; for (let j = 0; j < N; j++) if (j !== i) { const d = Math.hypot(L.x[i] - L.x[j], L.y[i] - L.y[j]); if (d < best) best = d; } s += best; }
  console.log(`   NaN=${bad} extent=[${minx.toFixed(0)}, ${maxx.toFixed(0)}] meanNN=${(s / 200).toFixed(2)}`);
}

// --- 2b d3-force ---------------------------------------------------------------------------------
const d3 = { ...require('d3-force') };
for (const [N, E] of [[5000, 15000], [10000, 40000]]) {
  const g = AX.makeTestGraph(N, E);
  const L = AX.communityLayout(g);
  for (const seeded of [false, true]) {
    const nodes = Array.from({ length: N }, (_, i) => seeded ? { x: L.x[i], y: L.y[i] } : {});
    const links = Array.from({ length: E }, (_, e) => ({ source: g.src[e], target: g.dst[e] }));
    const sim = d3.forceSimulation(nodes)
      .force('charge', d3.forceManyBody().strength(-30).theta(0.9).distanceMax(600))
      .force('link', d3.forceLink(links).distance(30).strength((l) => 1 / Math.min(g.degree[l.source.index], g.degree[l.target.index])))
      .force('x', d3.forceX().strength(0.02)).force('y', d3.forceY().strength(0.02))
      .stop();
    const t0 = performance.now(); sim.tick(1); const t1 = performance.now();
    const ticks = seeded ? 60 : 300;
    sim.tick(ticks - 1); const t2 = performance.now();
    console.log(`d3-force ${N}/${E} seeded=${seeded} ticks=${ticks}`.padEnd(52), `${(t2 - t0).toFixed(0)} ms total, ${((t2 - t1) / (ticks - 1)).toFixed(2)} ms/tick`);
  }
}

// --- van Wijk & Nuij ------------------------------------------------------------------------------
function flyTo(a, b, rho = Math.SQRT2) {            // a, b = { x, y, w }  (w = visible world width)
  const rho2 = rho * rho, rho4 = rho2 * rho2;
  const dx = b.x - a.x, dy = b.y - a.y, d2 = dx * dx + dy * dy;
  const cosh = Math.cosh, sinh = Math.sinh, tanh = Math.tanh;
  let S, at;
  if (d2 < 1e-12) {
    S = Math.log(b.w / a.w) / rho;
    at = (t) => ({ x: a.x + t * dx, y: a.y + t * dy, w: a.w * Math.exp(rho * t * S) });
  } else {
    const d1 = Math.sqrt(d2);
    const b0 = (b.w * b.w - a.w * a.w + rho4 * d2) / (2 * a.w * rho2 * d1);
    const b1 = (b.w * b.w - a.w * a.w - rho4 * d2) / (2 * b.w * rho2 * d1);
    const r0 = Math.log(Math.sqrt(b0 * b0 + 1) - b0), r1 = Math.log(Math.sqrt(b1 * b1 + 1) - b1);
    S = (r1 - r0) / rho;
    at = (t) => {
      const s = t * S, u = a.w / (rho2 * d1) * (cosh(r0) * tanh(rho * s + r0) - sinh(r0));
      return { x: a.x + u * dx, y: a.y + u * dy, w: a.w * cosh(r0) / cosh(rho * s + r0) };
    };
  }
  return { at, length: Math.abs(S) };                // length is in "screen widths of perceived travel"
}
{
  const A = { x: 0, y: 0, w: 100 }, B = { x: 5000, y: 2000, w: 60 };
  const f = flyTo(A, B);
  const p0 = f.at(0), p1 = f.at(1), pm = f.at(0.5);
  console.log('flyTo start', p0, 'end', p1, 'mid', pm, 'S', f.length.toFixed(3));
  const f2 = flyTo(A, { x: 0, y: 0, w: 1000 });
  console.log('flyTo pure zoom mid', f2.at(0.5), 'S', f2.length.toFixed(3));
}

// --- critically damped spring (exact) -------------------------------------------------------------
function springTo(state, target, omega, dt) {       // state = { x, v }
  const d = state.x - target, e = Math.exp(-omega * dt), c = (state.v + omega * d) * dt;
  state.x = target + (d + c) * e;
  state.v = (state.v - omega * c) * e;
}
{
  const s = { x: 0, v: 0 }; let maxX = 0;
  for (let i = 0; i < 240; i++) { springTo(s, 1, 8, 1 / 60); maxX = Math.max(maxX, s.x); }
  const s2 = { x: 0, v: 0 }; for (let i = 0; i < 480; i++) springTo(s2, 1, 8, 1 / 120);
  console.log('spring after 4s @60Hz', s.x.toFixed(6), 'overshoot?', maxX > 1 + 1e-9, ' @120Hz', s2.x.toFixed(6));
  const a = { x: 0, v: 0 }, b = { x: 0, v: 0 };
  for (let i = 0; i < 30; i++) springTo(a, 1, 8, 1 / 60); for (let i = 0; i < 60; i++) springTo(b, 1, 8, 1 / 120);
  console.log('frame-rate independence at t=0.5s', a.x.toFixed(6), b.x.toFixed(6));
}

// --- Bayer matrix ---------------------------------------------------------------------------------
function bayer(x, y, bits) { let v = 0; for (let b = 0; b < bits; b++) v = (v << 2) | ((((x ^ y) >> b) & 1) << 1) | ((y >> b) & 1); return v; }
{
  const m4 = []; for (let y = 0; y < 4; y++) { const r = []; for (let x = 0; x < 4; x++) r.push(bayer(x, y, 2)); m4.push(r.join(' ')); }
  console.log('bayer4:', m4.join(' / '));
  const set = new Set(); for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) set.add(bayer(x, y, 3));
  console.log('bayer8 is a permutation of 0..63:', set.size === 64);
}
