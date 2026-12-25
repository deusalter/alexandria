#!/usr/bin/env node
// The plate of Uranographia: with one book, with ten and with six and thirty, no figure and no name lies on another, on the river of
// your notes, under the line at the foot or over the frame; and a name is never cut.
import assert from 'node:assert/strict';
import { FRAME, LEAD, layOut, linesOf, riverAt, stand, TALL, toSky } from '../ui/graphs/celestial/js/plate.js';

const TITLES = ['Leaves of Grass', 'Moby-Dick', 'The Divine Comedy', 'Walden', 'On the Origin of Species', 'Phaedrus', 'Your memory', 'Memoirs of Extraordinary Popular Delusions and the Madness of Crowds'];
const WEIGHTS = [300, 220, 140, 60, 40, 26, 12, 9, 6, 3], FOOT = { w: 352, h: 34 }, measure = (s) => 0.68 * s.length;
const books = (n) => Array.from({ length: n }, (_, k) => ({ name: TITLES[k % TITLES.length].toUpperCase(), weight: WEIGHTS[k % WEIGHTS.length] }));
/** What each of them takes: the figure, and its name under it. */
const boxes = (of, at) =>
  at.flatMap((p, k) => {
    const lines = linesOf(of[k].name, p.size, p.wide + 1, measure), top = p.y + p.r * 1.02;
    return [
      { k, x0: p.x - p.r * 0.9, x1: p.x + p.r * 0.9, y0: p.y - p.r, y1: p.y + p.r },
      { k, x0: p.x - p.wide / 2, x1: p.x + p.wide / 2, y0: top, y1: top + p.size * LEAD * lines.length },
    ];
  });

let failed = 0;
function test(name, fn) {
  try {
    fn();
    console.log(`PASS: ${name}`);
  } catch (e) {
    failed++;
    console.log(`FAIL: ${name} — ${e.message}`);
  }
}
for (const [w, h] of [[1280, 736], [1920, 1016]])
  for (const n of [1, 4, 13, 36])
    test(`${w} by ${h}, ${n} books: everything has a place of its own`, () => {
      const us = Math.max(1, Math.min(1.44, Math.min(w, h) / 1000)), of = books(n), river = h * 0.06;
      const { at } = layOut({ w, h, of, order: of.map((_, k) => k), river, foot: FOOT, measure, us }), all = boxes(of, at), frame = 0.6 * FRAME * us;
      const stream = Array.from({ length: 200 }, (_, k) => riverAt(k / 199, w, h));
      for (const a of all) {
        assert.ok(a.x0 > -w / 2 + frame && a.x1 < w / 2 - frame && a.y0 > -h / 2 + frame && a.y1 < h / 2 - frame, `${of[a.k].name} lies over the frame`);
        assert.ok(a.x0 > -w / 2 + FOOT.w || a.y1 < h / 2 - FOOT.h, `${of[a.k].name} lies under the line at the foot`);
        assert.ok(!stream.some(([x, y]) => x > a.x0 && x < a.x1 && y > a.y0 - river * 0.6 && y < a.y1 + river * 0.6), `${of[a.k].name} lies in the river`);
        for (const b of all) if (b.k > a.k) assert.ok(Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) < 3 || Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0) < 3, `${of[a.k].name} lies on ${of[b.k].name}`);
      }
      const span = Math.max(...at.map((p) => p.x)) - Math.min(...at.map((p) => p.x));
      if (n >= 13) assert.ok(span > w * 0.66, `they fill only ${Math.round((span / w) * 100)} % of its width`);
    });
test('a name is written whole, whatever its length', () => {
  for (const name of TITLES) for (const wide of [60, 140, 400]) assert.equal(linesOf(name, 14, wide, measure).join(' '), name);
});
test('a place on the plate is the same place in the sky', () => {
  const per = 736 / TALL;
  for (const [x, y] of [[0, 0], [500, -300], [-620, 340]]) {
    const v = toSky(x, y, per), th = Math.acos(v[2]), flat = Math.hypot(v[0], v[1]) || 1;
    assert.ok(Math.hypot((-v[1] / flat) * th * per - x, (v[0] / flat) * th * per - y) < 1e-6);
    const [c, right, up] = stand(x, y, per);
    for (const [a, b] of [[c, right], [c, up], [right, up]]) assert.ok(Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) < 1e-9);
  }
});
console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
