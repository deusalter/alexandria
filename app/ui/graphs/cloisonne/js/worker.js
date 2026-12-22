// worker.js — the window is laid out, cut and leaded off the main thread. It stays alive afterwards so that an
// agent's re-leading (blooms moved, panes re-cut, lead re-run) also happens here while the window keeps its frame rate.
import { buildWorld, packGpuBuffers, computeBloomRoutes } from './build.js';

let A = null, cache = null, args = null;
const STATIC_KEYS = [
  'src', 'dst', 'ek', 'ep', 'econf', 'type', 'cl', 'prov', 'deg', 'year', 'real', 'off', 'adj', 'adjE',
  'lot', 'lotHead', 'lotCluster', 'lotMembers', 'mainLot', 'motifNode', 'isHead',
  'area', 'rr', 'bloomAgg', 'lotAgg', 'yearF', 'opal',
];
function collectBuffers(obj, seen, out) {
  if (!obj || typeof obj !== 'object') return;
  if (ArrayBuffer.isView(obj)) {
    const b = obj.buffer;
    if (b && !seen.has(b)) { seen.add(b); out.push(b); }
    return;
  }
  if (Array.isArray(obj)) { for (let i = 0; i < obj.length; i++) collectBuffers(obj[i], seen, out); return; }
  for (const k of Object.keys(obj)) collectBuffers(obj[k], seen, out);
}
function prepare(W, isRelead) {
  W.gpu = packGpuBuffers(W);
  W.bloomRoutes = computeBloomRoutes(W);
  cache = W.local;
  delete W.local;
  delete W.g;
  delete W.t;
  delete W.leadClass;
  delete W.polys;
  delete W.cellVerts;
  delete W._dist; delete W._prev; delete W._heapV; delete W._heapD; delete W._owner; delete W._stamp; delete W._st;
  if (isRelead) { for (const k of STATIC_KEYS) delete W[k]; }
  const transfer = [];
  collectBuffers(W, new Set(), transfer);
  return { W, transfer };
}

self.onmessage = (ev) => {
  const m = ev.data;
  try {
    if (m.cmd === 'build') {
      // The page sends what the layout reads of its graph. The typed arrays go back to it with the window: a copy each time.
      A = { makeGraph: () => m.graph, graphToTyped: () => structuredClone(m.typed), dateOf: (ref) => m.dates[ref] };
      args = { n: m.n, seed: m.seed };
      const t0 = performance.now();
      const W = buildWorld(A, { ...args, progress: (msg, transfer) => self.postMessage(msg, transfer || []) });
      const { W: out, transfer } = prepare(W, false);
      out.workerMs = performance.now() - t0;
      self.postMessage({ type: 'done', W: out }, transfer);
    } else if (m.cmd === 'relead') {
      const t0 = performance.now();
      const W = buildWorld(A, { ...args, local: cache, relead: m.relead });
      const { W: out, transfer } = prepare(W, true);
      out.workerMs = performance.now() - t0;
      self.postMessage({ type: 'releaded', id: m.id, W: out }, transfer);
    }
  } catch (e) {
    self.postMessage({ type: 'error', id: m.id, message: String(e && e.stack || e) });
  }
};
