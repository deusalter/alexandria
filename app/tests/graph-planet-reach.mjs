#!/usr/bin/env node
// The land of the Planet leaves out the massifs that are too far from a place to have any of its ground (ui/graphs/planet/js/):
// none that counts, and nearly all the others.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { reachOf } from '../ui/graphs/planet/js/sphere.js';

let failed = 0;
const test = (name, fn) => {
  try {
    fn();
    console.log(`PASS: ${name}`);
  } catch (e) {
    failed++;
    console.log(`FAIL: ${name} — ${e.message}`);
  }
};
const WIDTHS = [0.01, 0.05, 0.12, 0.3, 0.7, 1.2, 1.6, 1.69, 2.4, 9];
const share = (angle, width) => Math.exp(-2 * (angle / width) ** 2) ** 2; // as the shader has it
const seen = (angle, width) => Math.fround(Math.cos(angle)) >= Math.fround(reachOf(width));

test('no massif is left out that has a millionth of the ground or more', () => {
  for (const width of WIDTHS)
    for (let angle = 0; angle <= Math.PI; angle += 0.0005)
      if (share(angle, width) >= 1e-6) assert.ok(seen(angle, width), `one ${width} wide is left out ${angle.toFixed(4)} away, with ${share(angle, width)} of the ground`);
});
test('what is a little farther is left out', () => {
  for (const width of WIDTHS.filter(w => w * 1.9 < Math.PI)) assert.ok(!seen(width * 1.9, width), `one ${width} wide is asked from ${width * 1.9} away`);
});
test('the shader asks this before it works out how far a massif is', () => {
  const land = fs.readFileSync(new URL('../ui/graphs/planet/js/gl.js', import.meta.url), 'utf8');
  const loop = land.slice(land.indexOf('float tw = 0.0, fold = 0.0;'), land.indexOf('float itw = 1.0 / max(tw'));
  assert.ok(loop.indexOf('continue') > 0 && loop.indexOf('continue') < loop.indexOf('acos('), loop);
});
// A small graphics card keeps such an array outside its registers: the land of the Planet took two and a half times as long with four of them.
test('no graph is drawn with an array of its own that a loop reads', () => {
  const graphs = new URL('../ui/graphs/', import.meta.url);
  const files = fs.readdirSync(graphs, { recursive: true }).filter(name => name.endsWith('.js'));
  assert.ok(files.length > 20, `only ${files.length} files were read`);
  for (const name of files)
    for (const [i, line] of fs.readFileSync(new URL(name.replaceAll('\\', '/'), graphs), 'utf8').split('\n').entries())
      if (!/\b(const|uniform)\b/.test(line)) assert.doesNotMatch(line, /\b(float|u?int|bool|[iub]?vec[234]|mat[234]) +\w+\[\w+\]/, `${name}:${i + 1}`);
});
console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
