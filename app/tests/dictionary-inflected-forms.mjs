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

check('noun phrases keep the word itself first while keeping the base verb available below', () => {
  const cases = [
    ['ground', 'unless where man has broken', '.', 'ground', 'noun', 'grind'],
    ['ground', 'as before I had daily lost', 'in the pursuit, I now gained on him', 'ground', 'noun', 'grind'],
    ['ground', 'to have cleared twenty-five feet on level', '. Without factitious support', 'ground', 'noun', 'grind'],
    ['ground', 'It was mentioned that upon first breaking', 'in the whale’s back', 'ground', 'noun', 'grind'],
    ['ground', 'Rio de la Plata, or the in-shore', 'off Peru.', 'ground', 'noun', 'grind'],
    ['ground', 'what is called the Seychelle', 'in the Indian ocean', 'ground', 'noun', 'grind'],
    ['ground', 'human life but from the vantage', 'of what we should call', 'ground', 'noun', 'grind'],
    ['ground', 'The insects in Madeira which are not', '-feeders, and which', 'ground', 'noun', 'grind'],
    ['Ground', 'at our only field known to fame, Concord Battle', '; but I was so low', 'ground', 'noun', 'grind'],
    ['wound', 'Sentences broken, gunshot', 'in the breast, cavalry skirmish', 'wound', 'noun', 'wind'],
    ['wound', 'My', 'still aches.', 'wound', 'noun', 'wind'],
    ['rose', 'He is ashamed before the blade of grass or the blowing', '. These roses under my window', 'rose', 'noun', 'rise'],
    ['bound', 'at one', '.', 'bound', 'noun', 'bind'],
  ];

  for (const [word, before, after, wantWord, wantPos, secondBase] of cases) {
    const entries = lookup(word, { before, after });
    const first = entries[0];
    const g = first?.groups?.[0];
    const gotWord = first?.word?.toLowerCase() || '';
    const gotPos = g?.pos || first?.pos || '';
    assert.equal(gotWord, wantWord, `${word} in "${before} [${word}] ${after}": expected ${wantWord}, got ${gotWord} (${gotPos})`);
    assert.equal(gotPos, wantPos, `${word} in "${before} [${word}] ${after}": expected ${wantPos}, got ${gotPos}`);
    assert.ok(
      entries.slice(1).some((e) => e.word?.toLowerCase() === secondBase),
      `${word} in "${before} [${word}] ${after}": expected ${secondBase} kept as a secondary entry`,
    );
  }
});

check('review follow-up verb, imperative, relative-clause, and participial cases resolve cleanly', () => {
  const cases = [
    ['wound', 'For by a word we', 'a thousand, and at one blow', 'wound', 'verb'],
    ['bore', 'They', 'a hole in the plank.', 'bore', 'verb'],
    ['saw', 'I', 'logs for a living.', 'saw', 'verb'],
    ['lay', 'we accordingly', 'to, hoping that some change', 'lie', 'verb'],
    ['lay', 'insects who', 'up food before death', 'lay', 'verb'],
    ['Lay', '', 'the book on the table.', 'lay', 'verb'],
    ['bore', 'Blessed be she who', 'thee in her bosom.', 'bear', 'verb'],
    ['bore', 'Upon my temples he who', 'the keys;', 'bear', 'verb'],
    ['fell', 'All', '.', 'fall', 'verb'],
    ['fell', 'on whose carpet the sun rarely', ', was the pine wood', 'fall', 'verb'],
    ['fell', 'the leaves', 'early.', 'fall', 'verb'],
    ['ground', 'We drank', 'coffee.', 'grind', 'verb'],
    ['ground', 'The corn was', '.', 'grind', 'verb'],
    ['ground', 'and then are more quickly', 'into pebbles, sand, or mud.', 'grind', 'verb'],
    ['bound', '', 'on other conquests', 'bound', 'adjective'],
    ['left', 'The old man', '.', 'leave', 'verb'],
    ['close', 'The other, who', 'by me treads the sand', 'close', 'adjective'],
  ];

  for (const [word, before, after, wantWord, wantPos] of cases) {
    const got = top(word, { before, after });
    assert.equal(got.word, wantWord, `${word} in "${before} [${word}] ${after}": expected ${wantWord}, got ${got.word} (${got.pos})`);
    assert.equal(got.pos, wantPos, `${word} in "${before} [${word}] ${after}": expected ${wantPos}, got ${got.pos}`);
  }
});

check('thirteen common irregular past forms lead with the base verb after a person subject and keep the other reading when called for', () => {
  const pairs = [
    // saw: past of see vs tool / cutting verb
    ['saw', 'I', 'the trees.', 'see', 'verb'],
    ['saw', 'I', 'a tree.', 'see', 'verb'],
    ['saw', 'John', 'the trees along the ridge.', 'see', 'verb'],
    ['saw', 'She', 'a log on the shore.', 'see', 'verb'],
    ['saw', 'He', 'the timber in the yard.', 'see', 'verb'],
    ['saw', 'I', 'through the beam of light a moth.', 'see', 'verb'],
    ['saw', 'I', 'off the end of the pier a boat.', 'see', 'verb'],
    ['saw', 'We', 'firewood for sale.', 'see', 'verb'],
    ['saw', 'We', 'timber stacked by the road.', 'see', 'verb'],
    ['saw', 'They', 'wood floating down the river.', 'see', 'verb'],
    ['saw', 'He will', 'the timber before dusk.', 'saw', 'verb'],
    ['saw', 'They', 'planks in half.', 'saw', 'verb'],
    ['saw', 'They', 'firewood into lengths with a hand saw.', 'saw', 'verb'],
    ['saw', 'We', 'off the dead branch.', 'saw', 'verb'],
    ['saw', 'They', 'through the oak log.', 'saw', 'verb'],
    ['saw', 'The rusty', 'hung on the shed wall.', 'saw', 'noun'],
    // left: past of leave vs direction
    ['left', 'I', 'the house before dawn.', 'leave', 'verb'],
    ['left', 'Turn to the', 'at the corner.', 'left', 'noun'],
    // felt: past of feel vs fabric
    ['felt', 'I', 'the cold wind on my face.', 'feel', 'verb'],
    ['felt', 'She bought green', 'for the hat.', 'felt', 'noun'],
    // found: past of find vs establish
    ['found', 'I', 'the brass key under the mat.', 'find', 'verb'],
    ['found', 'They plan to', 'a library in the town.', 'found', 'verb'],
    // lay: past of lie vs place down
    ['lay', 'I', 'down on the warm grass.', 'lie', 'verb'],
    ['lay', 'I', 'the letter on the desk.', 'lay', 'verb'],
    // bore: past of bear vs drill / weary
    ['bore', 'I', 'the heavy pack up the hill.', 'bear', 'verb'],
    ['bore', 'They', 'a hole in the oak plank.', 'bore', 'verb'],
    // wound: past of wind vs injury / injure
    ['wound', 'I', 'the brass clock before bed.', 'wind', 'verb'],
    ['wound', 'The deep', 'healed slowly.', 'wound', 'noun'],
    // ground: past of grind vs earth
    ['ground', 'I', 'the coffee beans fresh.', 'grind', 'verb'],
    ['ground', 'He sat down on the cold', '.', 'ground', 'noun'],
    // rose: past of rise vs flower
    ['rose', 'I', 'early before sunrise.', 'rise', 'verb'],
    ['rose', 'She picked a white', 'from the garden.', 'rose', 'noun'],
    // bound: past of bind vs headed / leap
    ['bound', 'I', 'the letters with twine.', 'bind', 'verb'],
    ['bound', 'The ferry is', 'for Lisbon.', 'bound', 'adjective'],
    // lit: past of light vs illuminated adjective
    ['lit', 'I', 'the lamp at dusk.', 'light', 'verb'],
    ['lit', 'A brightly', 'room welcomed them.', 'lit', 'adjective'],
    // shot: past of shoot vs gunfire noun
    ['shot', 'I', 'an arrow at the target.', 'shoot', 'verb'],
    ['shot', 'A single', 'echoed through the woods.', 'shot', 'noun'],
    // fell: past of fall vs cut down trees
    ['fell', 'I', 'down the narrow stairs.', 'fall', 'verb'],
    ['fell', 'John', 'silent at once.', 'fall', 'verb'],
    ['fell', 'The lumberjacks', 'tall pines for timber.', 'fell', 'verb'],
  ];

  for (const [word, before, after, wantWord, wantPos] of pairs) {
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
