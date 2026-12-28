#!/usr/bin/env node
// Layout and visual fault audit across every place of Alexandria in theme: habitus.
import { runThemeAudit } from './helpers/nothing-cropped.mjs';
process.exit(await runThemeAudit('habitus'));
