#!/usr/bin/env node
// Folded left-bar corner clearance across all 17 places at 1920x1080 and 1280x800 (themes part A: 6 themes).
import { runFoldedCornerSuite } from './helpers/folded-corner.mjs';

await runFoldedCornerSuite(
  ['mordant', 'proof', 'legenda', 'glossa', 'zwischenraum', 'habitus'],
  { shotsDir: process.env.FOLDED_CORNER_SHOTS || '' },
);
