#!/usr/bin/env node
// Whole-screen layout audit for Mordant day, part C (Reader scrolled & facing, Studio dashboard & chapter)
// at 1280x800, 1440x900, and 1920x1080 with left bar open and folded.
import { runWholeScreenAudit } from './helpers/nothing-cropped.mjs';

process.exitCode = await runWholeScreenAudit('mordant', 'day', { part: 'rs' });
