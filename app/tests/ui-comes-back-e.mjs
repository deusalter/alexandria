#!/usr/bin/env node
// UI test: going from place to place all day leaves nothing behind (helpers/comes-back.mjs): settings.
import { comesBackIn } from './helpers/comes-back.mjs';

await comesBackIn('Settings');
