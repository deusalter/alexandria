#!/usr/bin/env node
// Shared navigation check (part E): Cloisonné.
import { runGraphNavSuite } from './helpers/graph-nav.mjs';

const failed = await runGraphNavSuite([
  ['Cloisonné', 'cloisonne'],
]);
process.exit(failed ? 1 : 0);
