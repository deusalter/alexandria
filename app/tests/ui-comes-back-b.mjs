#!/usr/bin/env node
// UI test: going from place to place all day leaves nothing behind (helpers/comes-back.mjs): the Graph and every theme.
import { comesBackIn } from './helpers/comes-back.mjs';

await comesBackIn('The Graph and every theme');
