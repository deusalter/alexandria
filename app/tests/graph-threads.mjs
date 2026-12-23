// A thread of your notes can be pressed anywhere along it, however long it is drawn.
import assert from 'node:assert/strict';
import { createRunner } from './ui-harness.mjs';

globalThis.location = new URL('http://127.0.0.1/ui/graphs/celestial/index.html');
const { awayFrom } = await import('../ui/graphs/yours.js');
const runner = createRunner();

await runner.check('the whole of a long thread can be pressed, between its points as well as on them', async () => {
  const a = [40, 700], by = [700, 40], b = [1800, 650]; // across a wide window: its points stand some 40 px apart
  for (let s = 0.07; s < 0.93; s += 0.0137) {
    const q = 1 - s, on = [q * q * a[0] + 2 * q * s * by[0] + s * s * b[0], q * q * a[1] + 2 * q * s * by[1] + s * s * b[1]];
    assert.ok(awayFrom([a, by, b], ...on) < 1, 'on the thread at ' + s.toFixed(3) + ': ' + awayFrom([a, by, b], ...on));
  }
  assert.ok(awayFrom([a, by, b], 700, 700) > 7, 'and not from far off');
  assert.equal(awayFrom([], 10, 10), Infinity, 'a thread with an end that is not drawn');
});
process.exit(runner.finish() ? 1 : 0);
