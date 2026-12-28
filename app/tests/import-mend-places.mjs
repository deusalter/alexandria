import assert from 'node:assert/strict';
import { mendBrokenWordsInBook } from '../server/import/mend-words.mjs';
import { mendScanFaultsInBook } from '../server/import/mend-scan.mjs';
import { replayFurtherOnChapter, replayOffsetOnChapter, replaySpanOnChapter } from '../server/import/mend-places.mjs';

function trialCtx(lines, options = {}) {
  const blocks = lines.map((text, i) => ({ id: 't:'.concat(i + 1), n: i + 1, page: i + 1, kind: 'p', text }));
  const chapter = { id: 't', title: 'At sea', blocks: structuredClone(blocks), form: 'prose' };
  const report = { ops: [], removed: new Set() };
  for (const mend of [mendScanFaultsInBook, mendBrokenWordsInBook]) {
    mend({ title: 'At sea', language: 'English', kind: 'novel' }, [{ data: chapter }],
      { report, preserveBlockIds: true, ...options });
  }
  const index = list => new Map(list.map(b => [b.id, b]));
  return { oldBlocksById: index(blocks), newBlocksById: index(chapter.blocks), ops: report.ops, blocks, chapter };
}

function trial(lines, options = {}) {
  const ctx = trialCtx(lines, options);
  return (n, start, end, quote, toId, until) => replaySpanOnChapter(ctx.blocks[n - 1].id, start, end, quote, {
    oldBlocksById: ctx.oldBlocksById, newBlocksById: ctx.newBlocksById, ops: ctx.ops, toId, until,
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

// Single-offset replay (place.*.at, mid.at, bookmarks[*].at) across within-block edits and merges.
const offCtx = trialCtx(['She stood Wait\u00ac ing by the pier at dawn.', 'Another wait\u00ad ing note stood below.']);
assert.deepEqual(replayOffsetOnChapter('t:1', 27, offCtx), { block: 't:1', at: 25 });
assert.deepEqual(replayOffsetOnChapter('t:2', 18, offCtx), { block: 't:2', at: 16 });

// Multi-paragraph `further` mark across two blocks with edits, and across a rejoined cut paragraph.
const fRec = {
  textId: 't',
  target: 't:1',
  start: 10,
  end: 27,
  further: [{ block: 't:2', start: 8, end: 22 }],
  quote: 'Wait\u00ac ing by the \n\nwait\u00ad ing note',
};
const fPlaced = replayFurtherOnChapter(fRec, offCtx);
assert.deepEqual(fPlaced, {
  target: 't:1',
  start: 10,
  end: 25,
  further: [{ block: 't:2', start: 8, end: 20 }],
  quote: 'Waiting by the \n\nwaiting note',
});

const cutCtx = trialCtx(['Having searched the ledgers for the channel,', 'it had struck me that the tide would turn.']);
const cutFurther = replayFurtherOnChapter({
  textId: 't',
  target: 't:1',
  start: 32,
  end: 44,
  further: [{ block: 't:2', start: 0, end: 16 }],
  quote: 'the channel,\n\nit had struck me',
}, cutCtx);
assert.deepEqual(cutFurther, {
  target: 't:1',
  start: 32,
  end: 61,
  clearFurther: true,
  quote: 'the channel, it had struck me',
});

console.log('PASS: stored chapter marks at both edges, across cuts, in chains, offsets, further spans and at refused joins');
console.log('failed: 0');
