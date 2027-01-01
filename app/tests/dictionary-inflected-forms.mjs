#!/usr/bin/env node
// Inflected verb forms lead with their base verb sense unless the sentence calls for the own-entry homograph.
import assert from 'node:assert/strict';
import { lookup } from '../server/dictionary/english.mjs';

let failed = 0;
function check(name, fn) {
  try {
    fn();
    console.log(`PASS ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`FAIL ${name} — ${String(err?.message || err).replace(/\s+/g, ' ').trim()}`);
  }
}

const top = (word, opts) => {
  const e = lookup(word, opts)[0];
  const g = e?.groups?.[0];
  return {
    word: e?.word?.toLowerCase() || '',
    form: e?.form || null,
    pos: g?.pos || e?.pos || '',
    def: g?.senses?.[0]?.definition || e?.brief || '',
  };
};

check('"stopped" leads with stop (verb) bare and in verb context, and keeps stopped (adj) for a blocked nose', () => {
  const bare = top('stopped');
  assert.equal(bare.word, 'stop');
  assert.equal(bare.pos, 'verb');

  const verb1 = top('stopped', { before: 'and presently in going out I', after: 'at the door.' });
  assert.equal(verb1.word, 'stop');
  assert.equal(verb1.pos, 'verb');

  const verb2 = top('stopped', { before: 'Before it', after: 'running with a muffled rattle' });
  assert.equal(verb2.word, 'stop');
  assert.equal(verb2.pos, 'verb');

  const adj = top('stopped', { before: 'He spoke through a', after: 'nose.' });
  assert.equal(adj.word, 'stopped');
  assert.equal(adj.pos, 'adjective');
});

check('twenty common inflected forms and homographs lead with the right base word and POS in classic sentences', () => {
  const cases = [
    ['left', 'Which never yet a living person', '.', 'leave', 'verb'],
    ['left', 'Besides his essays and lectures Emerson', 'some poetry', 'leave', 'verb'],
    ['found', 'Midway upon the journey of our life I', 'myself within a forest dark', 'find', 'verb'],
    ['bound', 'And I, who had my head with horror', ', Said: Master', 'bind', 'verb'],
    ['bound', 'will you have the kindness to inform me whither you are', '?', 'bound', 'adjective'],
    ['saw', 'Speak will I of the other things I', 'there.', 'see', 'verb'],
    ['rose', 'and her courage', 'to support her in her adversity.', 'rise', 'verb'],
    ['rose', 'emptied his glass with great resolution, and we', '.', 'rise', 'verb'],
    ['lay', 'The fallacy', 'in the immense concession', 'lie', 'verb'],
    ['lay', 'We accordingly', 'to, hoping that some change', 'lie', 'verb'],
    ['felt', 'The poet chanting was', 'to be a divine man.', 'feel', 'verb'],
    ['felt', 'I must own I', 'a little proud', 'feel', 'verb'],
    ['ground', 'This we passed over even as firm', '; Through portals seven', 'ground', 'noun'],
    ['ground', 'The grain was', 'to fine flour.', 'grind', 'verb'],
    ['wound', 'The', 'cicatrizes and falls off from him', 'wound', 'noun'],
    ['wound', 'Black rags were', 'round their loins', 'wind', 'verb'],
    ['bore', 'how heavily I', 'the disappointment.', 'bear', 'verb'],
    ['bore', 'which our Saviour', 'upon the cross', 'bear', 'verb'],
    ['spoke', 'As I', ', a dark gloom spread', 'speak', 'verb'],
    ['spoke', 'gathered about it', 'of penury in its worst shape.', 'speak', 'verb'],
    ['fell', 'And as a man whom sleep hath seized I', '.', 'fall', 'verb'],
    ['fell', 'And', ', even as a dead body falls.', 'fall', 'verb'],
    ['mine', 'Before', 'eyes did one present himself', 'mine', 'pronoun'],
    ['lead', 'and I will be thy guide, And', 'thee hence', 'lead', 'verb'],
    ['wind', 'The land of tears gave forth a blast of', ',', 'wind', 'noun'],
    ['tear', 'To', 'treasure out of the bowels of the land', 'tear', 'verb'],
    ['close', 'draws to a', '.', 'close', 'noun'],
    ['close', 'with their heads', 'together in an everlasting confab.', 'close', 'adjective'],
    ['minute', 'and into every', 'detail of the measures', 'minute', 'adjective'],
    ['minute', 'became more sombre every', ', as if angered', 'minute', 'noun'],
    ['object', 'And let no one', 'that it is too general;', 'object', 'verb'],
    ['object', 'Henceforth it is an', 'of beauty', 'object', 'noun'],
    ['present', 'Before mine eyes did one', 'himself,', 'present', 'verb'],
  ];

  for (const [word, before, after, wantWord, wantPos] of cases) {
    const got = top(word, { before, after });
    assert.equal(got.word, wantWord, `${word} in "${before} [${word}] ${after}": expected ${wantWord}, got ${got.word} (${got.pos})`);
    assert.equal(got.pos, wantPos, `${word} in "${before} [${word}] ${after}": expected ${wantPos}, got ${got.pos}`);
  }
});

check('infinitive, modal, determiner, and transitive slots keep the own-entry homograph instead of over-promoting', () => {
  const cases = [
    ['found', 'They mean to', 'a city on the hill.', 'found', 'verb'],
    ['saw', 'He will', 'the timber before dusk.', 'saw', 'verb'],
    ['lay', 'Please', 'the book down on the table.', 'lay', 'verb'],
    ['left', 'Turn to the', 'side of the road.', 'left', 'adjective'],
    ['rose', 'She picked a red', 'from the garden.', 'rose', 'noun'],
    ['spoke', 'A broken', 'in the wooden wheel.', 'spoke', 'noun'],
    ['fell', 'They went to', 'the old oak.', 'fell', 'verb'],
    ['bore', 'This will', 'the audience.', 'bore', 'verb'],
    ['bound', 'The ship was', 'for Boston.', 'bound', 'adjective'],
    ['present', 'At the', 'time we wait.', 'present', 'adjective'],
    ['close', 'Please', 'the door quietly.', 'close', 'verb'],
    ['tear', 'She shed a', 'for him.', 'tear', 'noun'],
    ['wind', 'Remember to', 'the clock tonight.', 'wind', 'verb'],
  ];

  for (const [word, before, after, wantWord, wantPos] of cases) {
    const got = top(word, { before, after });
    assert.equal(got.word, wantWord, `${word} in "${before} [${word}] ${after}": expected ${wantWord}, got ${got.word} (${got.pos})`);
    assert.equal(got.pos, wantPos, `${word} in "${before} [${word}] ${after}": expected ${wantPos}, got ${got.pos}`);
  }
});

check('unknown inflected forms return empty without inventing a lemma or sense', () => {
  assert.deepEqual(lookup('glorped'), []);
  assert.deepEqual(lookup('glorped', { before: 'He', after: 'at the door.' }), []);
  assert.deepEqual(lookup('blorped', { before: 'The boat was', after: 'by the tide.' }), []);
  assert.deepEqual(lookup('quizzled', { before: 'I', after: 'the page.' }), []);
  assert.deepEqual(lookup('xyzzyq'), []);
});

console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
