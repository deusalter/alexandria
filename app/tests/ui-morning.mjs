#!/usr/bin/env node
// The morning page. What is checked is in helpers/morning.mjs, and the four longest of it in ui-morning-b.mjs.
process.argv.splice(2, Infinity, 'part=1');
await import('./helpers/morning.mjs');
