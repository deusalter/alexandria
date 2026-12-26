#!/usr/bin/env node
// UI test: the titles in the pixel graph with five hundred books. What is checked is in helpers/graph-names-many.mjs.
import { crowded } from './helpers/graph-names-many.mjs';

await crowded('five hundred books', ['--books', '500']);
