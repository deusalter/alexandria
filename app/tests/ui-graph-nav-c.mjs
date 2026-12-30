#!/usr/bin/env node
// The flock settles between gestures. Give it its own suite on software-rendered machines.
import { runGraphNavSuite } from './helpers/graph-nav.mjs';

process.exit(await runGraphNavSuite([['Murmuration', 'murmuration']]));
