#!/usr/bin/env node
// UI test: graphs draw when they are shown and rest when nothing moves. What is checked is in helpers/graph-rest.mjs.
import { restSuite } from './helpers/graph-rest.mjs';

await restSuite(['celestial', 'pixelfield', 'cloisonne']);
