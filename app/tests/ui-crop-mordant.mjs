#!/usr/bin/env node
// Layout audit suite for Mordant (all pages, day and night, 1024/1280/1920).
import { runThemeAudit } from './helpers/nothing-cropped.mjs';

process.exitCode = await runThemeAudit('mordant');
