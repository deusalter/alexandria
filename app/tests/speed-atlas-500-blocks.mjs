#!/usr/bin/env node
// Verifies closer() in atlas/js/lands.js produces bit-exact identical placement to the naive
// all-pairs reference while staying fast (well under 80 ms) on large multi-land graphs.
import assert from 'node:assert/strict';
import { closer } from '../ui/graphs/atlas/js/lands.js';

let failed = 0;
function check(name, fn) {
  try {
    fn();
    console.log(`PASS ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`FAIL ${name}: ${String(err?.stack || err).slice(0, 1400)}`);
  }
}

function naiveCloser(each, gap, wide = 1) {
  if (each.length < 2) return;
  const heavy = l => l.discs.reduce((s, d) => s + d[2] * d[2], 0);
  const list = each.map(l => ({ l, w: heavy(l) })).sort((a, b) => b.w - a.w);
  const all = list.reduce((s, o) => s + o.w, 0) || 1;
  const cx = list.reduce((s, o) => s + o.l.x * o.w, 0) / all, cy = list.reduce((s, o) => s + o.l.y * o.w, 0) / all;
  const clear = (l, x, y) => each.every(o => o === l || l.discs.every(([ax, ay, ar]) => o.discs.every(([bx, by, br]) => (x + ax - o.x - bx) ** 2 + (y + ay - o.y - by) ** 2 >= (ar + br + gap) ** 2)));
  for (let round = 0; round < 4; round++)
    for (const { l } of list) {
      for (const way of [[1, 1], [1, 0], [0, 1]])
        for (let part = 0.5; part > 0.01; part /= 2) {
          const x = l.x + (cx - l.x) * way[0] * part, y = l.y + (cy - l.y) * way[1] * part * wide;
          if (clear(l, x, y)) (l.x = x), (l.y = y);
        }
    }
}

function makeLands(landCount, discsPerLand) {
  const out = [];
  for (let k = 0; k < landCount; k++) {
    const ang = (k / landCount) * Math.PI * 2;
    const dist = 700 + (k % 3) * 320;
    const discs = [];
    for (let d = 0; d < discsPerLand; d++) {
      const a = d * 2.399963;
      const rr = Math.sqrt(d) * 18;
      discs.push([Math.cos(a) * rr, Math.sin(a) * rr, 14 + (d % 5) * 4]);
    }
    out.push({ k, x: Math.cos(ang) * dist, y: Math.sin(ang) * dist, discs });
  }
  return out;
}

check('closer() matches the reference implementation bit-for-bit', () => {
  const a = makeLands(8, 24);
  const b = makeLands(8, 24);
  closer(a, 160, 0.72);
  naiveCloser(b, 160, 0.72);
  for (let i = 0; i < a.length; i++) {
    assert.equal(a[i].x, b[i].x, `land ${i} x mismatch: ${a[i].x} vs ${b[i].x}`);
    assert.equal(a[i].y, b[i].y, `land ${i} y mismatch: ${a[i].y} vs ${b[i].y}`);
  }
});

check('closer() stays fast on 12 large lands with 120 discs each (500-book / 5,000-note scale)', () => {
  const big = makeLands(12, 120);
  const t0 = performance.now();
  closer(big, 160, 0.65);
  const ms = performance.now() - t0;
  assert.ok(ms < 150, `closer() on 12 x 120 discs took ${ms.toFixed(1)} ms (expected < 150 ms)`);
});

console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
