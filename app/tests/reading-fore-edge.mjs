import assert from 'node:assert/strict';
import { readingDays } from '../ui/reading/days.js';
import { buildForeEdge, coverageOf, lightOfHour, suggestTrimSeconds } from '../ui/reading/fore-edge-data.js';

// 1. Hour lights
assert.equal(lightOfHour(new Date(2026, 11, 20, 7, 30).toISOString()), 'morning');
assert.equal(lightOfHour(new Date(2026, 11, 20, 13, 15).toISOString()), 'noon');
assert.equal(lightOfHour(new Date(2026, 11, 20, 19, 45).toISOString()), 'lamp');
assert.equal(lightOfHour(new Date(2026, 11, 20, 23, 10).toISOString()), 'night');
assert.equal(lightOfHour(new Date(2026, 11, 21, 1, 20).toISOString()), 'night');

// 2. Exact reread overlaps and white skipped intervals
const cov = coverageOf([
  { f0: 0.05, f1: 0.25 },
  { f0: 0.15, f1: 0.35 },
  { f0: 0.50, f1: 0.70 },
]);
assert.ok(Math.abs(cov.coveredFrac - 0.50) < 1e-6, 'union coverage preserves skipped gap');
assert.equal(cov.reread.length, 1);
assert.ok(Math.abs(cov.reread[0].f0 - 0.15) < 1e-6 && Math.abs(cov.reread[0].f1 - 0.25) < 1e-6 && cov.reread[0].depth === 2);

// 3. Trim suggestion for a sitting left open while away
assert.equal(suggestTrimSeconds({ seconds: 3600, words: 3300 }, { wpm: 220 }, null), 900);
assert.equal(suggestTrimSeconds({ seconds: 60, words: 200 }, { wpm: 220 }, null), null);

// 4. Full model: monthly piles with empty gap months, mark slips, remaining time
function sit(id, book, chapter, y, m, d, h, mins, from, words) {
  const start = new Date(y, m - 1, d, h, 15, 0);
  const seconds = mins * 60;
  return {
    id, book, chapter, kind: 'read',
    start: start.toISOString(), end: new Date(start.getTime() + seconds * 1000).toISOString(),
    from, to: from + words, seconds, words, pages: words / 250, printed: false,
    paceWords: words, paceSeconds: seconds,
  };
}
const rows = [
  sit('s1', 'w-a', 't-a-1', 2026, 5, 10, 20, 20, 0, 4400),
  sit('s2', 'w-a', 't-a-2', 2026, 5, 11, 20, 20, 0, 4400),
  // 3-month silence (Jun, Jul, Aug empty) before September
  sit('s3', 'w-b', 't-b-1', 2026, 9, 20, 8, 25, 0, 5000),
  sit('s4', 'w-b', 't-b-2', 2026, 9, 21, 21, 30, 0, 6600),
];
const now = new Date(2026, 8, 21, 23, 0).getTime();
const rd = readingDays(rows, {}, now);
const booksInfo = new Map([
  ['w-a', {
    id: 'w-a', title: 'Book A', short: 'Book A', author: 'Author A', pages: 120, heightMm: 200, spineColor: '#445566',
    texts: [{ id: 't-a-1', title: 'One', words: 15000 }, { id: 't-a-2', title: 'Two', words: 15000 }],
    annotations: [{ id: 'a-1', textId: 't-a-1', target: 't-a-1:2', kind: 'note', quote: 'Hello', note: 'My note' }],
  }],
  ['w-b', {
    id: 'w-b', title: 'Book B', short: 'Book B', author: 'Author B', pages: 300, heightMm: 224, spineColor: '#773322',
    texts: [{ id: 't-b-1', title: 'One', words: 35000 }, { id: 't-b-2', title: 'Two', words: 40000 }],
    annotations: [],
  }],
]);

const model = buildForeEdge(rd, '2026', booksInfo);
assert.equal(model.mode, 'year', 'multi-month span uses monthly piles');
assert.equal(model.piles.length, 5, 'May through September represented');
assert.equal(model.piles[0].books.length, 1, 'May has Book A');
assert.equal(model.piles[1].books.length, 0, 'June is empty tabletop');
assert.equal(model.piles[2].books.length, 0, 'July is empty tabletop');
assert.equal(model.piles[3].books.length, 0, 'August is empty tabletop');
assert.equal(model.piles[4].books.length, 1, 'September has Book B');
assert.equal(model.books[0].slips.length, 1, 'places mark/note slip');
assert.equal(model.books[0].slips[0].hasNote, true);
assert.ok(model.books[1].leftSeconds > 0, 'computes honest remaining time from pace');

console.log('Reading fore-edge data: all passed');
