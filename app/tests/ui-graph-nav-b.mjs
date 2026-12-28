#!/usr/bin/env node
// Shared navigation check (part B): Murmuration, Pixelfield, and Planet.
import { runGraphNavSuite } from './helpers/graph-nav.mjs';

const failed = await runGraphNavSuite([
  ['Murmuration', 'murmuration'],
  ['Pixelfield', 'pixelfield'],
  ['Planet', 'planet'],
]);
process.exit(failed ? 1 : 0);
