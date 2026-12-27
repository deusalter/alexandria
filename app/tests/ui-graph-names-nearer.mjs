#!/usr/bin/env node
// UI test: the titles in the pixel graph drawn nearer, with ten books. What is checked is in helpers/graph-names-many.mjs.
import { crowded } from './helpers/graph-names-many.mjs';

await crowded('ten books, nearer', [], '&zoom=mid');
