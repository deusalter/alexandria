#!/usr/bin/env node
// Shared navigation check (part D): Planet.
import { runGraphNavSuite } from './helpers/graph-nav.mjs';

const failed = await runGraphNavSuite([
  ['Planet', 'planet'],
]);
process.exit(failed ? 1 : 0);
