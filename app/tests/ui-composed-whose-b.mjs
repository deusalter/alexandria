#!/usr/bin/env node
// UI test (part B): what holds in Uranographia, Pixelfield, and Cloisonné whatever an agent composes (part A: ui-composed-whose.mjs).
import { runComposedWhose } from './helpers/composed-whose.mjs';

await runComposedWhose(['celestial', 'pixelfield', 'cloisonne']);
