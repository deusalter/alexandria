import assert from 'node:assert/strict';
import { countSittings, groupSittings, readingDays, pace, sum } from '../ui/reading/days.js';
import { lastLine } from '../ui/reading/last-line.js';
import { buildCandleTable } from '../ui/reading/candles-data.js';
import { sitting } from './looks/reading-sitting.mjs';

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

const interrupted = Object.freeze(sitting().map(Object.freeze));
const whole = readingDays(interrupted, {}, Date.UTC(2026, 11, 26, 19, 30));
assert.deepEqual(whole.rows, interrupted);
assert.deepEqual(whole.brief, []);
assert.equal(whole.run, 1);
assert.equal(whole.thisWeek, 720);
assert.equal(whole.thisYear, 720);
assert.equal(whole.evening.seconds, 720);
assert.equal(sum(whole.hours.get(14), 'seconds'), 720);
assert.equal(lastLine(interrupted), '12 min · 26 December 2026');
const table = buildCandleTable(whole);
assert.equal(table.todaySlot.seconds, 720);
assert.equal(table.todaySlot.rows.length, 48);
assert.equal(table.currentBook.totalSeconds, 720);
assert.equal(table.overallPace, null, 'only confirmed passages can establish pace');
assert.equal(table.todaySlot.notches.length, 0);

const short = (start, seconds = 40, kind) => read('2026-01-10T' + start, seconds / 60, kind);
const a = short('10:00:00'), b = short('11:00:00');
const count = rows => readingDays(rows, {}, now);
assert.deepEqual(count([a]).brief, [a]);
assert.deepEqual(count([a, b]).brief, [a, b]);
assert.equal(count([a, { ...short('10:00:40'), book: 'other' }]).brief.length, 2);
assert.equal(count([a, short('10:05:40.001', 20)]).brief.length, 2);
const joined = count([a, short('10:05:40', 20, 'aside'), short('10:10:00', 15), short('11:00:00', 60)]);
assert.equal(joined.thisWeek, 135, 'asides bridge a pause but the gaps add nothing');
assert.equal(buildCandleTable(joined).todaySlot.notches.length, 1);
const morning = count([short('03:59:20', 30), short('03:59:50', 30, 'aside')]);
assert.deepEqual([...morning.days].map(([date, d]) => [date, d.seconds]), [['2026-01-09', 40], ['2026-01-10', 20]]);
assert.deepEqual([...morning.hours].map(([h, rows]) => [h, sum(rows, 'seconds')]), [[3, 40], [4, 20]]);
const live = (rows, active) => buildCandleTable(count(rows), { active });
assert.ok(live([], a).empty);
assert.ok(live([a], b).empty);
assert.ok(live([a], short('10:00:00', 50)).empty, 'the live clock already includes its checkpoint');
assert.equal(live([a], short('10:00:00', 70)).todaySlot.seconds, 70);
assert.equal(live([a], short('10:00:40', 20)).todaySlot.seconds, 60);
assert.equal(live([short('09:00:00', 60)], a).todaySlot.live, false, 'an earlier sitting cannot qualify a new one');
console.log('PASS each book counts whole sittings across notes, pauses, checkpoints and the morning boundary');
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

// Whole-sitting grouping: stretches less than 30 minutes apart belong to one sitting, across midnight too.
{
  const burst = Array.from({ length: 31 }, (_, i) => {
    const start = Date.UTC(2026, 11, 26, 20, 0, i * 12);
    const end = start + 10 * 1000;
    return { id: `j-${i}`, book: 'w-moby-dick', start: new Date(start).toISOString(), end: new Date(end).toISOString(), seconds: 10 };
  });
  assert.equal(countSittings(burst), 1, '31 short stretches in 6 minutes count as 1 sitting');
  assert.equal(groupSittings(burst)[0].seconds, 310);

  // Across midnight (< 30 min gap joins; >= 30 min gap splits).
  const midnightJoined = [
    { id: 'm1', book: 'w-moby-dick', start: '2026-12-26T23:40:00Z', end: '2026-12-26T23:55:00Z', seconds: 900 },
    { id: 'm2', book: 'w-moby-dick', start: '2026-12-27T00:24:59Z', end: '2026-12-27T00:35:00Z', seconds: 600 },
  ];
  assert.equal(countSittings(midnightJoined), 1, 'stretches 29m59s apart across midnight belong to one sitting');
  assert.equal(readingDays(midnightJoined, {}, Date.parse('2026-12-27T12:00:00Z')).books.get('w-moby-dick').sittings, 1, 'readingDays shares the same sitting count');

  const midnightSplit = [
    { id: 'm1', book: 'w-moby-dick', start: '2026-12-26T23:40:00Z', end: '2026-12-26T23:55:00Z', seconds: 900 },
    { id: 'm2', book: 'w-moby-dick', start: '2026-12-27T00:25:00Z', end: '2026-12-27T00:35:00Z', seconds: 600 },
  ];
  assert.equal(countSittings(midnightSplit), 2, 'stretches 30 minutes apart are two sittings');

  // Unsorted input & distinct books counted per book.
  const mixed = [
    { id: 'b2', book: 'w-other', start: '2026-12-26T20:05:00Z', end: '2026-12-26T20:10:00Z', seconds: 300 },
    { id: 'a2', book: 'w-moby-dick', start: '2026-12-26T20:15:00Z', end: '2026-12-26T20:20:00Z', seconds: 300 },
    { id: 'a1', book: 'w-moby-dick', start: '2026-12-26T20:00:00Z', end: '2026-12-26T20:04:00Z', seconds: 240 },
  ];
  assert.equal(countSittings(mixed), 2, 'unsorted stretches group cleanly per book');
}
console.log('Reading days: all passed');
