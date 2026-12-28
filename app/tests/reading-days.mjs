import assert from 'node:assert/strict';
import { readingDays, pace, sum } from '../ui/reading/days.js';
import { lastLine } from '../ui/reading/last-line.js';

process.env.TZ = 'America/New_York';
function read(date, minutes = 15, kind = 'read') {
  const t = Date.parse(date.length === 10 ? date + 'T19:00:00' : date);
  const seconds = minutes * 60, words = kind === 'aside' ? 0 : minutes * 200;
  return { id: date, book: 'w-walden', kind, from: 0, to: words, start: new Date(t).toISOString(), end: new Date(t + seconds * 1000).toISOString(),
    seconds, words, pages: words / 250, paceWords: words, paceSeconds: words ? seconds : 0 };
}

const rows = [read('2026-01-02'), read('2026-01-03', 4), read('2026-01-05'), read('2026-01-07'), read('2026-01-09')];
const now = Date.parse('2026-01-10T14:00:00');
const tally = opts => readingDays(rows, opts, now);
assert.equal(tally().run, 1);
assert.equal(tally({ rest: [0], forgive: true }).longest, 3);
assert.equal(tally({ rest: [0], forgive: true }).run, 1);
assert.equal(tally({ rest: [0, 2, 4], minutes: 4 }).run, 5);
assert.equal(tally({ rest: [0, 2, 4], minutes: 4 }).thisWeek, 45 * 60);
assert.equal(tally().thisYear, 64 * 60);
assert.equal(readingDays([], {}, now).run, 0);
console.log('PASS rest, one missed day per week, no penalty for today');
for (const [date, seconds] of [['2026-03-08T01:30:00-05:00', 5400], ['2026-11-01T01:30:00-04:00', 12600]]) {
  const row = read(date, 240), { days, hours } = readingDays([row], {}, Date.parse(row.end));
  assert.equal(days.size, 2);
  assert.equal([...days.values()][0].seconds, seconds);
  const [a, b] = [...days.values()].map(d => d.rows[0]);
  assert.equal(a.to, b.from);
  assert.equal(b.to, row.to);
  assert.equal(a.words + b.words, row.words);
  assert.equal(sum([...hours.values()].flat(), 'seconds'), row.seconds);
}
const night = readingDays([read('2026-01-01T01:00:00')], {}, now);
assert.deepEqual([...night.days.keys()], ['2025-12-31']);
assert.equal(night.thisYear, 0);
assert.deepEqual(pace([read('2026-01-01'), read('2026-01-02', 30, 'aside')]), { wpm: 200, pph: 48, printed: false });
assert.equal(pace([read('2026-01-01', 12, 'listen')]), null);
assert.equal(lastLine([]), '');
assert.equal(lastLine([read('2026-01-01', 12, 'aside')]), '');
const visit = read('2026-01-10T13:00:00', 20 / 60);
assert.equal(lastLine([visit]), '');
assert.equal(lastLine([read('2026-01-09', 5, 'aside'), visit]), '');
assert.equal(lastLine([read('2026-01-09', 59 / 60)]), '');
assert.equal(lastLine([read('2026-01-09', 1), visit]), '1 min · 9 January 2026');
const visits = [visit, read('2026-01-10T13:15:00', 20 / 60), read('2026-01-10T13:30:00', 20 / 60)];
const counted = readingDays([read('2026-01-09', 1), ...visits], { minutes: 1 }, now);
assert.deepEqual([...counted.days.keys()], ['2026-01-09']);
assert.equal(counted.run, 1);
assert.deepEqual(counted.brief, visits);
assert.equal(counted.books.get('w-walden').days.size, 1);
assert.equal(counted.thisYear, 60);
assert.equal(lastLine([read('2026-01-09', 1), ...visits]), '1 min · 9 January 2026');
const across = read('2026-01-09T19:59:30', 1);
assert.equal(lastLine([across]), '1 min · 9 January 2026');
const late = [read('2025-12-31T23:45:00', 30), read('2026-01-01T01:30:00', 30, 'listen')];
assert.equal(lastLine(late), '1 hour · 31 December 2025');
assert.equal(lastLine(late, { boundary: 0 }), '1 hour over 2 days · 31 December 2025 – 1 January 2026');
assert.equal(lastLine([read('2026-02-28'), read('2026-03-01T12:00:00')]), '30 min over 2 days · 28 February–1 March 2026');
console.log('PASS the last line observes the chosen day boundary and recorded hours');
// Estimates, leafing and time with notes cannot establish a reading pace.
const five = read('2026-02-03', 5);
const enough = { wpm: 200, pph: 48, printed: false };
assert.equal(pace([{ ...five, paceWords: 999 }]), null);
assert.equal(pace([{ ...five, paceSeconds: 299 }]), null);
assert.equal(pace([{ ...five, paceSeconds: 0, paceWords: 0 }]), null);
assert.deepEqual(pace([read('2026-02-03', 2), read('2026-02-04', 3)]), enough);
const fast = { ...five, words: 5001, to: 5001, paceWords: 5001, pages: 5001 / 250 };
assert.equal(pace([fast]), null);
assert.deepEqual(pace([five, fast]), enough);
assert.equal(pace([{ ...fast, paceWords: 5000 }]).wpm, 1000);
assert.equal(pace([{ ...five, from: 1000, to: 0 }]), null);
console.log('Reading days: all passed');
