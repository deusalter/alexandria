#!/usr/bin/env node
// UI test: a graph is drawn with fewer pixels while it moves, on a computer that needs it. What is checked is in helpers/graph-pace.mjs.
import { paceSuite } from './helpers/graph-pace.mjs';

await paceSuite({ weak: ['celestial', 'cloisonne', 'planet'], strong: ['celestial'] });
