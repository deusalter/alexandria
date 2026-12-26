#!/usr/bin/env node
// UI test: a graph is drawn with fewer pixels while the camera travels, and with all of them at rest. What is checked is in helpers/graph-pace.mjs.
import { paceSuite } from './helpers/graph-pace.mjs';

await paceSuite(['celestial', 'cloisonne']);
