#!/usr/bin/env node
// The lines of a note where it is not open (the list of a folder, the margin, what is found): without the marks that only
// mean something in what is typed, and with every word, number and dash that was written.
import assert from 'node:assert/strict';
import { asRead, inThree, linkSays, opening } from '../ui/js/mind/read.js';

let failed = 0;
const check = (name, fn) => {
  try {
    fn();
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`FAIL: ${name} — ${String(err?.message || err).replace(/\s+/g, ' ').slice(0, 400)}`);
  }
};
const reads = pairs => {
  for (const [typed, read] of pairs) assert.equal(asRead(typed), read, JSON.stringify(typed));
};
/** A sentence with the words that lead here in «…», as it stands beside a note. */
const beside = said => {
  const start = said.indexOf('«'),
    stop = said.indexOf('»') - 1,
    [before, words, after] = inThree(said.replace(/[«»]/g, ''), start, stop);
  return `${before}«${words}»${after}`;
};

check('a number that ends a sentence, a dash and a sign of yours stay', () => {
  reads([
    ['We came in 1851. The ice was out.', 'We came in 1851. The ice was out.'],
    ['He was 42. Then he left.', 'He was 42. Then he left.'],
    ['1851. The year of the flood.', '1851. The year of the flood.'],
    ['The sea - a mirror - lay still.', 'The sea - a mirror - lay still.'],
    ['Whenever a + b > c, and a == b, wait.', 'Whenever a + b > c, and a == b, wait.'],
    ['First he said no.\nIn 1902. he said - perhaps.', 'First he said no.\nIn 1902. he said - perhaps.'],
  ]);
  const long = 'We came in 1851. The ice was out - all of it - and the boats lay by the wall. ';
  assert.equal(opening((long + long).slice(0, 140)), long + 'We came in 1851. The ice was out - all of it - and the boats…');
});

check('the marks before a line go, and those round its words', () => {
  reads([
    ['## The bar', 'The bar'],
    ['> [!note] Low water\n> twice a month', 'Low water\ntwice a month'],
    ['- [ ] Ask Tomas\n- [x] Count the steps', 'Ask Tomas\nCount the steps'],
    ['1. The post\n2. The bar', 'The post\nThe bar'],
    ['The **pilot** and the *boy*, ~~both~~ ==late==, `now`', 'The pilot and the boy, both late, now'],
    ['**Late** - and _tired_.', 'Late - and tired.'],
    ['| Day | Water |\n| --- | :-: |\n| 3 | low |', 'Day · Water · 3 · low'],
  ]);
});

check('the lines of a list stand apart when they come in one', () => {
  reads([
    ['- milk - eggs - bread', 'milk · eggs · bread'],
    ['- [ ] Ask Tomas - [x] Count the steps', 'Ask Tomas · Count the steps'],
    ['1. The post 2. The bar 3. The wall', 'The post · The bar · The wall'],
    ['1. We came in 51. The ice was out. 2. We left', 'We came in 51. The ice was out. · We left'],
    ['> Low water > twice a month', 'Low water twice a month'],
  ]);
});

check('a link says its own words, or the name of the note and the part of it', () => {
  for (const [inner, says] of [
    ['Ines Varga', 'Ines Varga'],
    ['Novel/Characters/Ines Varga', 'Ines Varga'],
    ['Ines Varga|the pilot', 'the pilot'],
    ['Ines Varga\\|the pilot', 'the pilot'],
    ['Ines Varga#Her brother', 'Ines Varga › Her brother'],
    ['Ines Varga#^x7', 'Ines Varga'],
    ['Ines Varga#^x7|she', 'she'],
    ['#Her brother', 'Her brother'],
    ['Plan.canvas', 'Plan'],
    ['Cast.base#Pilots', 'Cast, Pilots'],
  ])
    assert.equal(linkSays(inner), says, inner);
  reads([['She saw [[Novel/Tomas#^a1]] and [the bar](The%20bar.md), twice.[^1]', 'She saw Tomas and the bar, twice.']]);
});

check('a sentence beside a note reads as in its own note', () => {
  for (const [said, reads] of [
    ['Beans went in by the «[[South wall]]» today.', 'Beans went in by the «South wall» today.'],
    ['«![[Ines Varga#^x]]»', '«Ines Varga»'],
    ['- [ ] Ask «Ines» in 1851. Or not - perhaps.', 'Ask «Ines» in 1851. Or not - perhaps.'],
    ['> 2. **Then** «[[Ines Varga|Ines]]» left with [[Novel/Tomas]].', 'Then «Ines» left with Tomas.'],
    ['| 3 | low at 14:10 | «Ines» |', '3 · low at 14:10 · «Ines»'],
    ['| «[[Ines Varga\\|Ines]]» | 3 | |', '«Ines» · 3'],
    ['| 3 | with «Ines» and Tomas | **late** |', '3 · with «Ines» and Tomas · late'],
    ['*We asked «[[Ines Varga]]».* She said no.', 'We asked «Ines Varga». She said no.'],
    ['**«[[Ines Varga]]»** was late.', '«Ines Varga» was late.'],
    ['The old «Ines»', 'The old «Ines»'],
    ['So it stood: «![[Mole at noon.jpg|300]]»', 'So it stood: «Mole at noon.jpg»'],
    ['See «[the bar](The%20bar.md)».', 'See «the bar».'],
  ])
    assert.equal(beside(said), reads, said);
});

console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
