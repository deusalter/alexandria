// The old per-letter map is an oracle for both the normalized search
// text and the exact original positions used to show it in a note.
import assert from 'node:assert/strict';
import { bareWithPlaces, plain } from '../server/bare.mjs';

function perLetter(s) {
  const at = [], end = [];
  let text = '';
  for (const m of s.matchAll(/[\s\S]\p{M}*/gu)) {
    const piece = plain(m[0]);
    text += piece;
    for (let i = 0; i < piece.length; i++) {
      at.push(m.index);
      end.push(m.index + m[0].length);
    }
  }
  return { text, at, end };
}

const pieces = [
  '', 'Water', 'A', ' \n\r\t', '\u0308', '\u0308\u0301', 'a\u0301', 'ô', 'Æsir',
  'κόσμος', 'शहर', 'هَ', 'שָׁ', '각', '🗺️', 'ﬂ', '１', '\u0000', '\ud800', '\udc00',
];
for (const a of pieces) for (const b of pieces) for (const c of pieces) {
  const s = a + b + c;
  assert.deepEqual(bareWithPlaces(s), perLetter(s), JSON.stringify(s));
}

const passage = 'At noon the tide fell. '.repeat(175) + 'Cafe\u0301 by the sea.';
const original = String.prototype.normalize;
let calls = 0, result;
try {
  String.prototype.normalize = function (...args) {
    calls++;
    return original.apply(this, args);
  };
  result = bareWithPlaces(passage);
} finally {
  String.prototype.normalize = original;
}
assert.deepEqual(result, perLetter(passage));
assert.ok(calls <= 3, 'normalize the one marked letter, not every character in a long line');
console.log('failed: 0');
