#!/usr/bin/env node
// Shared navigation check (part A): Uranographia, hosted < 6 px contract, and keyboard walk. Cloisonné is in ui-graph-nav-e.mjs.
import { runGraphNavSuite } from './helpers/graph-nav.mjs';

const failed = await runGraphNavSuite(
  [
    ['Uranographia', 'celestial'],
  ],
  { includeContract: true, includeKeyboard: true },
);
process.exit(failed ? 1 : 0);
