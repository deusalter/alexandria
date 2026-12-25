#!/usr/bin/env node
// The Library of two more themes: all of them together take longer than a suite may. What is checked is in ui-shelves.mjs.
process.argv.splice(2, Infinity, 'fairsheet', 'selvedge');
await import('./ui-shelves.mjs');
