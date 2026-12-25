#!/usr/bin/env node
// The Library of two more themes. Which, and what is checked, is in ui-shelves.mjs.
process.argv.splice(2, Infinity, 'part=4');
await import('./ui-shelves.mjs');
