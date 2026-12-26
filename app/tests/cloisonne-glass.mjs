#!/usr/bin/env node
// In Cloisonné a book is known by the colour of its glass: up to ten books have ten colours, and in a larger library no two
// that lie side by side are alike. An agent that moves the books leaves each its colour.
import assert from 'node:assert/strict';
import { apart, chooseGlass } from '../ui/graphs/cloisonne/js/build.js';

let failed = 0;
const check = (name, fn) => {
  try {
    fn();
    console.log(`PASS ${name}`);
  } catch (error) {
    failed++;
    console.log(`FAIL ${name} — ${error.message}`);
  }
};
// Books in rows, each touching the ones around it.
const rows = (n, wide) => Array.from({ length: n }, (_, i) => ({ x: (i % wide) * 2, y: Math.floor(i / wide) * 2, r: 1, opal: false }));

check('ten books have ten colours that can be told apart', () => {
  const glass = chooseGlass(rows(10, 4));
  assert.equal(new Set(glass).size, 10);
  for (const [i, a] of glass.entries()) for (const b of glass.slice(i + 1)) assert.ok(apart(a, b) > 0.05, `${a} and ${b} are ${apart(a, b).toFixed(3)} apart`);
});
for (const [n, wide] of [[14, 4], [30, 6], [31, 7]])
  check(`of ${n} books, no two side by side are alike`, () => {
    const books = rows(n, wide), glass = chooseGlass(books);
    for (const [i, a] of books.entries())
      for (const [j, b] of books.entries())
        if (i < j && Math.hypot(a.x - b.x, a.y - b.y) < 2.5) assert.ok(apart(glass[i], glass[j]) > 0.08, `book ${i} and book ${j}: ${apart(glass[i], glass[j]).toFixed(3)}`);
  });
check('the folders of your notes take none of the colours', () => {
  const books = rows(8, 4), mixed = books.flatMap(b => [{ ...b, opal: true }, b]);
  assert.deepEqual(chooseGlass(mixed).filter((_, i) => i % 2), chooseGlass(books));
});
console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
