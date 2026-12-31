/* Lightweight door to places/graph.js so boot keeps the Graph screen lazy while hand, keys, rail and travel stay wired. */
import { worn } from './mind/compositions.js';
import { store } from './store.js';
import { currentTheme } from './themes.js';

const isNight = () => document.documentElement.dataset.light === 'night';
const graph = (id, name) => ({ id, name, embed: true, url: () => `graphs/${id}/index.html?embed=1&hosted=1` });

export const GRAPHS = {
  atlas: graph('atlas', 'Atlas'),
  celestial: graph('celestial', 'Uranographia'),
  cloisonne: graph('cloisonne', 'Cloisonné'),
  murmuration: graph('murmuration', 'Murmuration'),
  pixelfield: graph('pixelfield', 'Pixelfield'),
  planet: graph('planet', 'Planet'),
};

export const graphHost = {
  gid: null,
  frame: null,
  ready: false,
  shown: false,
  frames: {},
  win: () => null,
  gidOf: () => null,
  api: () => null,
  spec: () => GRAPHS[graphHost.gid],
  post: () => {},
  forwardD: () => {},
};

for (const id of ['pixelfield', 'murmuration']) {
  Object.assign(GRAPHS[id], {
    url: () => `graphs/${id}/index.html?embed=1&hosted=1${isNight() ? '&theme=night' : ''}`,
    told: () => graphHost.post({ type: 'graph.control', op: 'late', on: isNight() }, id),
  });
}

let impl = null;
export function registerGraph(mod) {
  impl = mod;
}

export function currentGraph(laidWorn = null) {
  if (impl) return impl.currentGraph();
  const active = laidWorn || worn();
  if (active?.graph) return active.graph;
  const chosen = store.get('graph.of.' + currentTheme().id, null);
  return GRAPHS[chosen] ? chosen : 'atlas';
}

export const readLegend = (...args) => (impl ? impl.readLegend(...args) : undefined);
export const closeGraphSelection = () => (impl ? impl.closeGraphSelection() : false);
