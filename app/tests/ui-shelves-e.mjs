#!/usr/bin/env node
// The Library of one more theme. Which, and what is checked, is in ui-shelves.mjs.
process.argv.splice(2, Infinity, 'part=5');
await import('./ui-shelves.mjs');
