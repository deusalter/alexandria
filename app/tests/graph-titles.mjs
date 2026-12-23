#!/usr/bin/env node
// What the graphs write beside a thing (ui/graphs/title.js).
import assert from 'node:assert/strict';
import { fitName, ownName } from '../ui/graphs/title.js';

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
test('a chapter in the shape of its book has only its own name', () => {
  assert.equal(ownName('The Divine Comedy · Inferno: Canto III', 'The Divine Comedy'), 'Inferno: Canto III');
  assert.equal(ownName('Moby-Dick · Loomings · ¶12', 'Moby-Dick'), 'Loomings · ¶12');
});
test('in another shape, and where there is nothing else to say, it keeps the whole', () => {
  for (const [label, shape] of [
    ['Moby-Dick · Loomings', 'The sea'],
    ['Moby-Dick', 'Moby-Dick'],
    ['Moby-Dick · ', 'Moby-Dick'],
    ['Moby-Dickens · One', 'Moby-Dick'],
    ['Loomings', ''],
  ])
    assert.equal(ownName(label, shape), label);
});
test('a long name ends where it can be said to end, else after a word', () => {
  assert.equal(fitName('Inferno: Canto XXXIII', 32), 'Inferno: Canto XXXIII');
  assert.equal(
    fitName('CHAPTER XXIII. OF THE LAWS OF NATURE, AND OF THE GREAT CONFUSION OF TONGUES', 46),
    'CHAPTER XXIII. OF THE LAWS OF NATURE',
  );
  assert.equal(fitName('A very long sentence — with a dash in the middle of it and more', 32), 'A very long sentence');
  assert.equal(fitName('Mr. Dombey and the Incredible Long Name That Goes On And On', 32), 'Mr. Dombey and the Incredible…');
});
test('a place in a text stays, as it tells two of them apart', () => {
  const [a, b] = [12, 13].map(n => fitName(`Rise O Days from Your Fathomless Deeps and Then Some · ¶${n}`, 40));
  assert.ok(a.endsWith(' · ¶12') && b.endsWith(' · ¶13'), a);
});
test('none is longer than its room', () => {
  const words = ['of', 'Nature,', 'the', 'CHAPTER', 'IX.', '—', 'fathomless', '·', '¶4', 'and:', 'supercalifragilisticexpialidocious'];
  let seed = 7;
  const some = n => (seed = (seed * 16807) % 2147483647) % n;
  for (let i = 0; i < 3000; i++) {
    const name = Array.from({ length: 1 + some(14) }, () => words[some(words.length)]).join(' '),
      most = 28 + some(30),
      said = fitName(name, most);
    assert.ok(said.length <= most && said.trim(), `${name} (${most}): ${said}`);
  }
});
console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
