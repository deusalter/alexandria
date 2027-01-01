#!/usr/bin/env node
// Shared navigation check (part A): Uranographia, Cloisonné, hosted < 6 px contract, and keyboard walk.
import { runGraphNavSuite } from './helpers/graph-nav.mjs';

const failed = await runGraphNavSuite(
  [
    ['Uranographia', 'celestial'],
    ['Cloisonné', 'cloisonne'],
  ],
  { includeContract: true, includeKeyboard: true },
);
process.exit(failed ? 1 : 0);
