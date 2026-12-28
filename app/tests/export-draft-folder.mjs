import assert from 'node:assert/strict';
import { chosen, projectIn } from '../ui/desk/scrivener.js';
import { parseDraftBuffer } from '../server/export/draft-import.mjs';
import { p, says, word } from './helpers/word-draft.mjs';

const files = [
  ['Shore/2 Sea/10 Bell.md', 'Three bells.'],
  ['Shore/2 Sea/2 Ferry.docx', word(p(says('The last ferry.')))],
  ['Shore/1 Land/Light.markdown', 'A window.'],
  ['Shore/1 Land/Dawn.md', 'The gulls.'],
  ['Shore/1 Land/~$Dawn.docx', 'Temporary'],
  ['Shore/.trash/Deleted.md', 'Gone.'],
  ['Shore/notes.dat', 'Unknown'],
];
const all = chosen(files.map(([path, data]) => {
  const file = new File([data], path.split('/').at(-1));
  Object.defineProperty(file, 'webkitRelativePath', { value: path });
  return file;
}));
const parse = async entries => {
  const packed = await projectIn(entries);
  return parseDraftBuffer(Buffer.from(await packed.arrayBuffer()), packed.name);
};
const book = await parse(all);
assert.equal(book.title, 'Shore');
assert.deepEqual(book.parts.map(x => x.title), ['1 Land', '2 Sea']);
assert.deepEqual(book.chapters.map(x => x.part), [1,1,2,2]);
assert.deepEqual(book.chapters.map(x => x.text), ['The gulls.', 'A window.', 'The last ferry.', 'Three bells.']);
const one = await parse(all.slice(1,2));
assert.equal(one.title, 'Shore');
assert.equal(one.chapters[0].text, 'The last ferry.');
assert.equal(one.parts[0].title, '2 Sea');
const plain = await parse(all.slice(2,4));
assert.equal(plain.chapters.length, 2);
assert.equal(plain.chapters[0].title, 'Dawn');
const varied = await parse(['A.md', 'Snapshots/B.md', 'Tide.md', 'Snapshots/C.md'].map(path => ({ path: 'River/' + path, file: () => new File(['Words.'], path) })));
assert.deepEqual(varied.parts.map(x => x.title), ['River', 'Snapshots']);
assert.deepEqual(varied.chapters.map(x => x.part), [1, 1, 2, 2]);
console.log('failed: 0');
