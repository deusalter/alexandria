import assert from 'node:assert/strict';
import AdmZip from 'adm-zip';
import { parseDraftBuffer } from '../server/export/draft-import.mjs';

const zip = new AdmZip();
for (const [file, text] of [
  ['01 The ferry.md', '## The ferry\n\nThey came.'],
  ['02-the-sound.md', '## The Sound ##\n\nThey left.'],
  ['03 Tide.md', '## Wind\n\nNot a duplicate.'],
  ['04-rain.md', 'It rained.'],
  ['05 Light.md', '---\ntitle: Light\n---\n\n### Light\n\nAt noon.'],
  ['06 A Road.md', '## A Road\n\n## A Road\n\nTwice.'],
  ['07 June.md', '## 07 June\n\nA date.'],
  ['1984.md', 'A year.'],
]) zip.addFile(file, Buffer.from(text));
const draft = await parseDraftBuffer(zip.toBuffer(), 'Shore.zip');
assert.deepEqual(draft.chapters.map(c => [c.title, c.text]), [
  ['The ferry', 'They came.'], ['The Sound', 'They left.'], ['Tide', '## Wind\n\nNot a duplicate.'],
  ['Rain', 'It rained.'], ['Light', 'At noon.'], ['A Road', '## A Road\n\nTwice.'], ['07 June', 'A date.'], ['1984', 'A year.'],
]);
console.log('failed: 0');
