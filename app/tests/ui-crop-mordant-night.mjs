#!/usr/bin/env node
// Layout audit suite for Mordant (all pages, night, 1024/1280/1920). Day is in ui-crop-mordant.mjs.
import { runThemeAudit } from './helpers/nothing-cropped.mjs';

process.exitCode = await runThemeAudit('mordant', ['night']);
