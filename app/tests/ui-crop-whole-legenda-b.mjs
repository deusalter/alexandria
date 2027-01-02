#!/usr/bin/env node
// Whole-screen layout audit for Legenda night, part B (Notes page & folder, Your reading, Graph, Settings, Search, Ask)
// at 1280x800, 1440x900, and 1920x1080 with left bar open and folded.
import { runWholeScreenAudit } from './helpers/nothing-cropped.mjs';

process.exitCode = await runWholeScreenAudit('legenda', 'night', { part: 'b' });
