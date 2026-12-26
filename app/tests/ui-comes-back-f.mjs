#!/usr/bin/env node
// UI test: going from place to place all day leaves nothing behind (helpers/comes-back.mjs): drafts brought in, earlier days and Discoveries.
import { comesBackIn } from './helpers/comes-back.mjs';

await comesBackIn('Drafts and days');
