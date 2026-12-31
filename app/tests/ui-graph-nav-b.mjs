#!/usr/bin/env node
// Shared navigation check (part B): Pixelfield. Planet is in ui-graph-nav-d.mjs.
import { runGraphNavSuite } from './helpers/graph-nav.mjs';

const failed = await runGraphNavSuite([
  ['Pixelfield', 'pixelfield'],
]);
process.exit(failed ? 1 : 0);
