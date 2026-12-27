#!/usr/bin/env node
// A heading of a lower level that stands before the first chapter, under a part's name or the book's, stays: it opens
// that chapter.
import assert from 'node:assert/strict';
import { createRunner } from './ui-harness.mjs';
import { splitBlocksIntoChapters } from '../server/import/common.mjs';

const runner = createRunner();
const WORDS = 'The boat went out in the dark and nobody saw it come back that year.';
const read = (...rows) => splitBlocksIntoChapters(rows.flat().map((r) => (Array.isArray(r) ? { kind: 'h', level: r[0], text: r[1] } : { kind: 'p', text: r })))
  .sections.map((s) => [s.title, ...s.bodyItems.map((b) => b.text)]);

await runner.check('under the name of a part', () => {
  assert.deepEqual(read([[1, 'Part One'], [3, 'A Note on the Text'], [2, 'The Gate'], WORDS, [1, 'Part Two'], [3, 'Another Note'], [2, 'The Door'], WORDS]),
    [['The Gate', 'A Note on the Text', WORDS], ['The Door', 'Another Note', WORDS]]);
});
await runner.check('under the title of the book', () => {
  assert.deepEqual(read([[1, 'The Hill'], [3, 'For Nora'], [2, 'The Gate'], WORDS, [2, 'The Door'], WORDS]),
    [['The Gate', 'For Nora', WORDS], ['The Door', WORDS]]);
});
await runner.check('without one, nothing is added', () => {
  assert.deepEqual(read([[1, 'Part One'], [2, 'The Gate'], WORDS, [1, 'Part Two'], [2, 'The Door'], WORDS]), [['The Gate', WORDS], ['The Door', WORDS]]);
});
runner.finish();
