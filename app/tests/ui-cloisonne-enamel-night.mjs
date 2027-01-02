#!/usr/bin/env node
// UI test: on Cloisonné at night (hour 22) every name can be read where it stands. Day (hour 12) is in ui-cloisonne-enamel.mjs.
import { enamelAt } from './helpers/cloisonne-enamel.mjs';

await enamelAt(22);
