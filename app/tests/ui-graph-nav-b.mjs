#!/usr/bin/env node
// Shared navigation check (part B): Pixelfield and Planet.
import { runGraphNavSuite } from './helpers/graph-nav.mjs';

const failed = await runGraphNavSuite([
  ['Pixelfield', 'pixelfield'],
  ['Planet', 'planet'],
]);
process.exit(failed ? 1 : 0);
