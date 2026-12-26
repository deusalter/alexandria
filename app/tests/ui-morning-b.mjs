#!/usr/bin/env node
// The morning page, second part: whatever leads can be read whole, in every theme, and what an agent made of the page. See helpers/morning.mjs.
process.argv.splice(2, Infinity, 'part=2');
await import('./helpers/morning.mjs');
