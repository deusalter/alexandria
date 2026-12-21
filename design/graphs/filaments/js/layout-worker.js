import { layoutWeb } from './layout.js';
self.onmessage = (ev) => {
  const { T, seed, parent, clusterHub } = ev.data;
  const L = layoutWeb(T, { seed, adjOffsets: T.adjOffsets, adjNeighbors: T.adjNeighbors, parent, clusterHub });
  self.postMessage(L, [L.pos.buffer, L.cent.buffer, L.crad.buffer, L.role.buffer, L.routes.buffer, L.bends.buffer]);
};
