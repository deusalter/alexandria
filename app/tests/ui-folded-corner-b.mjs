#!/usr/bin/env node
// Folded left-bar corner clearance across all 17 places at 1920x1080 and 1280x800 (themes part B: 5 themes).
import { runFoldedCornerSuite } from './helpers/folded-corner.mjs';

await runFoldedCornerSuite(
  ['engine', 'fairsheet', 'selvedge', 'tacet', 'lucubration'],
);
