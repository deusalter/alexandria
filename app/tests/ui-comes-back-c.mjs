#!/usr/bin/env node
// UI test: going from place to place all day leaves nothing behind (helpers/comes-back.mjs): writing and what belongs to it.
import { comesBackIn } from './helpers/comes-back.mjs';

await comesBackIn('Writing');
