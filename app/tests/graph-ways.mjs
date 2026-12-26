#!/usr/bin/env node
// The ways between the books in Pixelfield: with four books, with forty and with four hundred, none runs over a book that is not
// its own or over the page of your notes, no two run along each other, and where two cross neither bends.
import assert from 'node:assert/strict';
import { lay } from '../ui/graphs/pixelfield/js/ways.js';

const CELL = 19, BOX = { x: 0, y: 0, w: 1236, h: 640 };
const dice = (s) => () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648);

/** Books of this size strewn over the window, none on another; each tied to the next and to some others. */
function sea(count, r, shut = []) {
  const roll = dice(count), books = [];
  for (let tries = 0; books.length < count && tries < 90000; tries++) {
    const b = { x: 40 + roll() * (BOX.w - 80), y: 40 + roll() * (BOX.h - 80) };
    if (books.every((o) => Math.hypot(o.x - b.x, o.y - b.y) > 2 * r + (count < 100 ? 30 : 1)) && !shut.some((s) => b.x > s[0] - r && b.x < s[2] + r && b.y > s[1] - r && b.y < s[3] + r)) books.push(b);
  }
  assert.equal(books.length, count, 'the books do not fit into the window');
  const pairs = books.flatMap((_, a) => [1, 2 + (a % 3)].map((d) => ({ a, b: (a + d) % count, n: 1 + ((a * 7) % 9) }))).filter((p) => p.a < p.b);
  return { books, pairs, shut, cell: CELL, box: BOX, land: (x, y) => Math.max(0, ...books.map((b) => 1 - Math.hypot(b.x - x, b.y - y) / r)) };
}
function ways(given) {
  const all = lay(given); let done, turns = 0;
  do { done = all.next(); turns++; } while (!done.done);
  return { found: done.value, turns };
}
const pieces = (way) => way.slice(1).map((q, i) => [way[i], q]);
const flat = ([a, b]) => Math.abs(a[1] - b[1]) < 1e-6;
const within = (v, a, b) => v > Math.min(a, b) - 1e-6 && v < Math.max(a, b) + 1e-6;

for (const [count, r, least, shut] of [[4, 90, 1, [[560, 250, 700, 400]]], [13, 48, 0.9, []], [40, 26, 0.5, [[480, 200, 760, 420]]], [400, 7, 0, []]]) {
  const given = sea(count, r, shut), { found, turns } = ways(given), laid = found.map((way, k) => ({ way, ...given.pairs[k] })).filter((o) => o.way);
  const say = `${count} books: `;
  assert.ok(laid.length >= Math.min(60, given.pairs.length) * least, `${say}${laid.length} of ${given.pairs.length} pairs have a way`);
  assert.ok(laid.length <= 60, `${say}more than sixty ways are no picture any more`);
  assert.ok(turns > Math.min(60, given.pairs.length), `${say}it is not done a little at a time`);
  for (const o of laid) {
    const name = `${say}the way from ${o.a} to ${o.b}`;
    for (const [q, b] of [[o.way[0], given.books[o.a]], [o.way.at(-1), given.books[o.b]]]) assert.ok(Math.hypot(q[0] - b.x, q[1] - b.y) < r + 2 * CELL, `${name} does not reach its book`);
    for (const [p, q] of pieces(o.way)) {
      assert.ok(Math.abs(p[0] - q[0]) < 1e-6 || Math.abs(p[1] - q[1]) < 1e-6, `${name} runs aslant`);
      const long = Math.hypot(q[0] - p[0], q[1] - p[1]);
      for (let t = 0; t <= long; t += 4) {
        const x = p[0] + ((q[0] - p[0]) * t) / long, y = p[1] + ((q[1] - p[1]) * t) / long;
        given.books.forEach((b, k) => k === o.a || k === o.b || assert.ok(Math.hypot(b.x - x, b.y - y) > r - CELL, `${name} runs over book ${k}`));
        assert.ok(!shut.some((s) => x > s[0] && x < s[2] && y > s[1] && y < s[3]), `${name} runs over the page of your notes`);
      }
    }
  }
  const open = (q) => given.land(...q) <= 0.07 && !given.books.some((b) => Math.abs(b.x - q[0]) <= CELL / 2 && Math.abs(b.y - q[1]) <= CELL / 2); // on their own land ways may meet, and at a book smaller than a lane
  laid.forEach((o, i) => laid.slice(i + 1).forEach((u) => {
    for (const p of pieces(o.way)) for (const q of pieces(u.way)) {
      if (flat(p) === flat(q)) {
        const k = flat(p) ? 0 : 1, same = Math.abs(p[0][1 - k] - q[0][1 - k]) < 1e-6;
        const from = Math.max(Math.min(p[0][k], p[1][k]), Math.min(q[0][k], q[1][k])), to = Math.min(Math.max(p[0][k], p[1][k]), Math.max(q[0][k], q[1][k]));
        if (same && to - from > 1e-6) for (let t = from; t <= to; t += CELL) assert.ok(!open(k ? [p[0][0], t] : [t, p[0][1]]) || t === from || t === to, `${say}two ways run along each other`);
        continue;
      }
      const [h, v] = flat(p) ? [p, q] : [q, p], at = [v[0][0], h[0][1]];
      if (!within(at[0], h[0][0], h[1][0]) || !within(at[1], v[0][1], v[1][1]) || !open(at)) continue;
      for (const w of [o.way, u.way]) assert.ok(!w.some((c) => Math.abs(c[0] - at[0]) < 1e-6 && Math.abs(c[1] - at[1]) < 1e-6), `${say}a way bends where another crosses it`);
    }
  }));
  console.log(`  ok    ${count} books: ${laid.length} of ${given.pairs.length} pairs have a way of their own`);
}
// A book that was moved out of the window, a little or a good deal, on any side: the search ends, and what is still there keeps its ways.
for (const [x, y] of [30, 300, 570].flatMap((x) => [-300, -25, -5, 405, 415, 700].map((y) => [x, y])).concat([30, 200, 370].flatMap((y) => [-300, -5, 605, 900].map((x) => [x, y])), [[NaN, 30]])) {
  for (const [a, b] of [[0, 1], [1, 0]]) {
    const all = lay({ books: [{ x, y }, { x: 45, y: 45 }, { x: 545, y: 345 }], pairs: [{ a, b, n: 3 }, { a: 1, b: 2, n: 1 }], land: () => 0, cell: 10, box: { x: 0, y: 0, w: 600, h: 400 } });
    let step = all.next(); while (!step.done) step = all.next();
    assert.deepEqual(step.value.map((way) => !!way), [false, true], `a book at ${x}, ${y}`);
  }
}
console.log('  ok    a book beyond the window has no way, and the others keep theirs');
assert.deepEqual(ways({ ...sea(4, 90), pairs: [] }).found, []);
assert.deepEqual(ways({ books: [], pairs: [], land: () => 0, cell: CELL, box: BOX }).found, []);
console.log('failed: 0');
