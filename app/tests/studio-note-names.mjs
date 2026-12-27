import assert from 'node:assert/strict';
import { mentionsIn, mentionsName } from '../ui/studio/mentions.js';

for (const page of [
  'A book by the quay. Whoever knows “Keats” may ask Mr. Jones.',
  'Keatsian, sKeats, 2KEATS, Keats! [Quay]. A+B. Blue–grey.',
  'ſea salt, Keats and their École. Καφές. أبواب. 航海記.',
  '𝒜Quay and Quay𝒜, but no other case. A\u0301dele.',
  'Station1, STATION123. Station 42, Station at the pier, Sea \u201cMoon\u201d.\nChapter 1',
  'The sea '.repeat(32000) + ' Keats',
  '',
]) {
  const has = mentionsIn(page);
  for (const name of ['Keats', ' KEATS ', 'Quay', 'Jones', 'Mr. Jones', 'sea', 'école', 'καφές', 'أبواب', '航海記', 'A+B', '[Quay]', 'blue–grey', 'Station1', 'STATION123', 'Station 42', 'Station at the pier', 'Station at', 'Station', 'ation1', 'Sea “Moon”', 'Chapter 1', '', null]) {
    assert.equal(has(name), mentionsName(page, name), JSON.stringify([name, page]));
  }
}

const chapter = 'The tide comes in. '.repeat(3200) + 'Station 1100';
const has = mentionsIn(chapter);
const mixed = mentionsIn(chapter + ' ſea at King’s quay. Café. 海。');

const original = globalThis.RegExp;
let compiled = 0;
try {
  globalThis.RegExp = new Proxy(original, { construct(target, args) {
    compiled++;
    return Reflect.construct(target, args);
  } });
  for (let n = 0; n < 1100; n++) assert.equal(has('Station ' + n + ' at low tide'), false);
  for (let n = 0; n < 1100; n++) {
    assert.equal(mixed('Station ' + n + ' at low tide'), false);
    assert.equal(mixed('École numéro ' + n), false);
  }
  assert.equal(compiled, 0);
  assert.equal(has('TIDE'), true);
  assert.equal(compiled, 1);
} finally { globalThis.RegExp = original; }
// Compare the accelerated path with the literal Unicode check. Include
// pairs which can look alike to the prefilter but must not be accepted.
const names = ['ſea', 'Sea', 'King', 'King', 'İbis', 'ibis', 'Ḱing', 'École 7', 'école 7',
  'école 8', 'Ὀδός', 'Книга', '海岸線', '𐐀bc', '𐐨BC', 'a.b+', 'A[B]', 'Café', '吟唱詩', '123', 'a\u0301b'];
const sides = ['', ' ', 'a', '𐐨', 'K', '3', '“', '𝟘', 'Ж', '\n', '。', 'ſ'];
for (const term of names) for (const [i, side] of sides.entries()) {
  const page = side + term + sides[(i * 5) % sides.length] + ' The lighthouse at noon. 海。';
  const matches = mentionsIn(page);
  for (const name of names) assert.equal(matches(name), mentionsName(page, name), JSON.stringify([page, name]));
}
console.log('failed: 0');
