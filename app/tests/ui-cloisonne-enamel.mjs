#!/usr/bin/env node
// UI test: on Cloisonné by day (hour 12) every name can be read where it stands. Night (hour 22) is in ui-cloisonne-enamel-night.mjs.
import { enamelAt } from './helpers/cloisonne-enamel.mjs';

await enamelAt(12);
