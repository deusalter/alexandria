#!/usr/bin/env node
// With something chosen in a graph, no title stands under its card.
import { NAMES, besideCard, onShelves } from './helpers/graph-names.mjs';

await onShelves(['the ten books of the app'], async ({ check, srv, shelf }) => {
  for (const graph of Object.keys(NAMES)) await check(`${shelf} in ${graph}, with one chosen: no title stands under the card`, () => besideCard(srv, graph));
});
