/* Every place, by the first word of its address. Graph stays in the core shell; the rest load on demand (loader.js). */
import * as graph from './graph.js';

export const places = {
  graph,
};

export function registerPlace(surface, mod) {
  places[surface] = mod;
}
