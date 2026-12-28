import assert from 'node:assert/strict';
import { mendBrokenWordsInBook } from '../server/import/mend-words.mjs';
import { mendScanFaultsInBook } from '../server/import/mend-scan.mjs';
import { replaySpanOnChapter } from '../server/import/mend-places.mjs';

function trial(lines, options = {}) {
  const blocks = lines.map((text, i) => ({ id: 't:'.concat(i + 1), n: i + 1, page: i + 1, kind: 'p', text }));
  const chapter = { id: 't', title: 'At sea', blocks: structuredClone(blocks), form: 'prose' };
  const report = { ops: [], removed: new Set() };
  for (const mend of [mendScanFaultsInBook, mendBrokenWordsInBook]) {
    mend({ title: 'At sea', language: 'English', kind: 'novel' }, [{ data: chapter }],
      { report, preserveBlockIds: true, ...options });
  }
  const index = list => new Map(list.map(b => [b.id, b]));
  return (n, start, end, quote, toId, until) => replaySpanOnChapter(blocks[n - 1].id, start, end, quote, {
    oldBlocksById: index(blocks), newBlocksById: index(chapter.blocks), ops: report.ops, toId, until,
  });
}

const place = trial(['Wait\u00ac ing for the tide at the pier.']);
for (const [start, end, quote] of [[0, 9, 'Wait\u00ac ing'], [0, 4, 'Wait'], [6, 9, 'ing']]) {
  assert.deepEqual(place(1, start, end, quote), { target: 't:1', start: 0, end: 7, quote: 'Waiting', clearTo: false });
}
assert.equal(place(1, 2, 5, 'the'), null);
assert.equal(place(1, 0, 7, 'missing'), null);
assert.equal(place(1, 0, 4, 'tide').start, 16);
const lines = ['Having searched the ledgers for the channel,', 'it had struck me that the tide', 'would soon turn.', 'A final sentence.'];
const cut = trial(lines);
assert.equal(cut(1, lines[0].indexOf('the channel'), lines[0].length, 'the channel,\nit had', 't:2', 6).quote, 'the channel, it had');
assert.equal(cut(3, 0, 5, 'would').start, lines[0].length + lines[1].length + 2);
assert.equal(cut(4, 0, 1, 'A').target, 't:4');
assert.equal(trial(lines, { canMergeBlocks: () => false })(2, 0, 2, 'it').target, 't:2');
const broken = trial(['The first voyage was inter-', 'national travel and inter-', 'national trade.']);
assert.equal(broken(3, 0, 8, 'national').quote, 'international');
console.log('PASS: stored chapter marks at both edges, across cuts, in chains and at refused joins');
console.log('failed: 0');
