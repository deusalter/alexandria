#!/usr/bin/env node
// Pixelfield when an agent pushes the books apart (ui/graphs/pixelfield), until one stands at the edge of the window or beyond it.
import { movedSuite, parted, seed } from './helpers/graph-moved.mjs';

await movedSuite([['ten books', seed(), { 'pushed apart by an agent, to the edge and beyond': parted }]]);
