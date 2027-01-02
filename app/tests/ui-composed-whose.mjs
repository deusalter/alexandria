#!/usr/bin/env node
// UI test (part A): what holds in Planet and Murmuration whatever an agent composes (part B: ui-composed-whose-b.mjs).
import { runComposedWhose } from './helpers/composed-whose.mjs';

await runComposedWhose(['planet', 'murmuration']);
