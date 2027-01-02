#!/usr/bin/env node
// Layout audit suite for Mordant (all pages, day, 1024/1280/1920). Night is in ui-crop-mordant-night.mjs.
import { runThemeAudit } from './helpers/nothing-cropped.mjs';

process.exitCode = await runThemeAudit('mordant', ['day']);
