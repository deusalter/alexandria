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
test('a question stays a question, and no name ends in half a title of a person', () => {
  assert.equal(fitName('What Is an American? Letters from a Farmer in Pennsylvania', 30), 'What Is an American?');
  assert.equal(fitName('Westward Ho! or, The Voyages and Adventures of Sir Amyas Leigh', 16), 'Westward Ho!');
  assert.equal(fitName('Moby-Dick; or, The Whale', 14), 'Moby-Dick');
  assert.equal(fitName('The Strange Case of Dr. Jekyll and Mr. Hyde', 40), 'The Strange Case of Dr. Jekyll and…');
  assert.equal(fitName('Conversations of the late Prof. Dr. Heidenreich', 36), 'Conversations of the late…');
  assert.equal(fitName('What Is an American? Wait? Letters from a Farmer', 25), 'What Is an American?');
});
test('where too little would be left, a name ends in a short word rather than in half a word', () => {
  assert.equal(fitName('The Philosophy of Prof. Dr. Schopenhauer and His Followers', 38), 'The Philosophy of Prof. Dr…');
  assert.equal(fitName('The Life of Dr. Livingstone · Chapter 10', 38), 'The Life of Dr… · Chapter 10');
  assert.equal(fitName('Notes on St. Augustine · Book X: Memory', 38), 'Notes on St… · Book X: Memory');
  assert.equal(fitName('The Works of J. R. R. Tolkien · On Fairy-Stories', 44), 'The Works of J. R. R… · On Fairy-Stories');
  assert.equal(fitName('Mr. and Mrs. Bridge · Chapter 1: The House', 38), 'Mr. and Mrs… · Chapter 1: The House');
});
test('a place in a text stays, as it tells two of them apart', () => {
  const [a, b] = [12, 13].map(n => fitName(`Rise O Days from Your Fathomless Deeps and Then Some · ¶${n}`, 40));
  assert.ok(a.endsWith(' · ¶12') && b.endsWith(' · ¶13'), a);
});
test('a chapter with its book is named with it, whatever stands in the title of the book', () => {
  for (const book of [
    'Frankenstein; or, The Modern Prometheus',
    'Walden, and On the Duty of Civil Disobedience',
    'A History of Western Philosophy: Its Connection with Political and Social Circumstances',
    'The Strange Case of Dr. Jekyll and Mr. Hyde',
  ])
    for (const most of [38, 48, 60]) {
      const said = fitName(`${book} · Letter the Second`, most);
      assert.ok(said.endsWith(' · Letter the Second') && said.startsWith(book.slice(0, 6)), `${most}: ${said}`);
    }
  const said = fitName('The Strange Case of Dr. Jekyll and Mr. Hyde · Story of the Door', 60);
  assert.ok(!/ Dr(?: ·|$)/.test(said), said);
});
test('two that begin alike are told apart', () => {
  const [a, b] = ['First', 'Second'].map(n => fitName(`The Second Part: ${n} Chapter About the Weather on the Coast`, 38));
  assert.notEqual(a, b);
});
test('a letter of two halves is not cut in half', () => {
  for (let most = 24; most < 40; most++) assert.ok(fitName('🜁'.repeat(40), most).isWellFormed(), String(most));
});
test('none is longer than its room', () => {
  const words = ['of', 'Nature,', 'the', 'CHAPTER', 'IX.', '—', 'fathomless', '·', '·', '¶4', 'and:', 'supercalifragilisticexpialidocious'];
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
