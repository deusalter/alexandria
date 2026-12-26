#!/usr/bin/env node
// UI test: going from place to place all day leaves nothing behind (helpers/comes-back.mjs): the morning page, Ask and Search.
import { comesBackIn } from './helpers/comes-back.mjs';

await comesBackIn('The morning page, Ask and Search');
