import assert from 'node:assert/strict';
import { p, says, word } from './helpers/word-draft.mjs';
import AdmZip from 'adm-zip';
import { parseDraftBuffer } from '../server/export/draft-import.mjs';

const zip = new AdmZip();
for (const [file, text] of [
  ['01 The ferry.md', '# The ferry\n\nThey came.'],
  ['02-the-sound.md', '# The Sound #\n\nThey left.'],
  ['03 Tide.md', '# Wind\n\nNot a duplicate.'],
  ['04-rain.md', 'It rained.'],
  ['05 Light.md', '---\ntitle: Light\n---\n\n# Light\n\nAt noon.'],
  ['06 A Road.md', '# A Road\n\n# A Road\n\nTwice.'],
  ['07 June.md', '# 07 June\n\nA date.'],
  ['08 Pier.md', '## Before\n\nSubheading kept.'],
  ['09 Quay.md', '## Quay\n\nSame-title subheading kept.'],
  ['10 Bell.md', 'A sound.'], ['1984.md', 'A year.'],
]) zip.addFile(file, Buffer.from(text));
const draft = await parseDraftBuffer(zip.toBuffer(), 'Shore.zip');
assert.deepEqual(draft.chapters.map(c => [c.title, c.text]), [
  ['The ferry', 'They came.'], ['The Sound', 'They left.'], ['Wind', 'Not a duplicate.'],
  ['Rain', 'It rained.'], ['Light', 'At noon.'], ['A Road', '# A Road\n\nTwice.'], ['07 June', 'A date.'],
  ['Pier', '## Before\n\nSubheading kept.'], ['Quay', '## Quay\n\nSame-title subheading kept.'],
  ['Bell', 'A sound.'], ['1984', 'A year.'],
]);
const prose = word(p(says('The tide was up.')));
const standalone = await parseDraftBuffer(prose, '100 Years.docx');
assert.equal(standalone.title, '100 Years');
const folder = new AdmZip();
folder.addFile('2 Ferry.docx', prose);
folder.addFile('10 Bell.md', Buffer.from('A sound.'));
const mixed = await parseDraftBuffer(folder.toBuffer(), 'River.folder.zip');
assert.deepEqual(mixed.chapters.map(c => c.title), ['Ferry', 'Bell']);
console.log('failed: 0');
