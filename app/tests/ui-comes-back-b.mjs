#!/usr/bin/env node
// UI test: going from place to place all day leaves nothing behind (helpers/comes-back.mjs): notes, the Graph, every theme and Search.
import { comesBackIn } from './helpers/comes-back.mjs';

await comesBackIn('Notes, Ask and Search', 'The Graph and every theme', 'Searches');
