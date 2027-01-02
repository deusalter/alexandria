#!/usr/bin/env node
// What is there of a graph at a moment (ui/graphs/came.js): the days, the order within one, and how it stands again afterwards.
import assert from 'node:assert/strict';
import { ALWAYS, createCame, EVER, UNKNOWN } from '../ui/graphs/came.js';

let failed = 0;
const check = (name, fn) => {
  try {
    fn();
    console.log(`PASS: ${name}`);
  } catch (e) {
    failed++;
    console.log(`FAIL: ${name} — ${e.message.replace(/\s+/g, ' ')}`);
  }
};
// Two books and what belongs to them, one thing without a day, and four ties between them.
const nodes = [
  { id: 'w-1', type: 'work', cluster: 0, weight: 1 },
  { id: 'c-1', type: 'chapter', cluster: 0, weight: 5 },
  { id: 'c-2', type: 'chapter', cluster: 0, weight: 9 },
  { id: 'w-2', type: 'work', cluster: 1, weight: 1 },
  { id: 'n-1', type: 'note', cluster: 1, weight: 1 },
  { id: 'old', type: 'note', cluster: 1, weight: 1 },
];
const edges = [
  { source: 0, target: 1 },
  { source: 1, target: 3 },
  { source: 3, target: 5 },
  { source: 0, target: 2 },
];
const DAYS = {
  days: 3,
  nodes: [
    ['c-1', 0],
    ['c-2', 0],
    ['w-1', 0],
    ['w-2', 1],
    ['n-1', 2],
    ['somebody else', 1],
  ],
  edges: [0, 2, -1, 0],
};
const make = () => {
  let woken = 0;
  const came = createCame({ nodes, edges }, { wake: () => woken++ });
  return { came, woken: () => woken };
};
const there = came => nodes.filter((_, i) => came.there(i) === 1).map(n => n.id);
const tied = came => edges.map((_, e) => came.tieThere(e) === 1);

check('while nobody looks back everything is there', () => {
  const { came } = make();
  assert.equal(came.on, false);
  assert.equal(there(came).length, 6);
  came.door.came(DAYS);
  assert.equal(came.on, false);
  assert.equal(there(came).length, 6);
  assert.equal(came.at, EVER);
});
check('at the end of a day all of it is there, and nothing of the next', () => {
  const { came } = make();
  came.door.came(DAYS);
  came.door.moment(0);
  assert.deepEqual(there(came), ['old'], 'what has no day was there from the start');
  came.door.moment(1);
  assert.deepEqual(there(came), ['w-1', 'c-1', 'c-2', 'old']);
  assert.equal(came.there(3), 0);
  came.door.moment(2);
  assert.deepEqual(there(came), ['w-1', 'c-1', 'c-2', 'w-2', 'old']);
  came.door.moment(3);
  assert.equal(there(came).length, 6);
});
check('within a day a book comes before its chapters, and the greater before the smaller', () => {
  const { came } = make();
  came.door.came(DAYS);
  const [book, small, large] = came.things;
  assert.ok(book < large && large < small, `${[book, small, large]}`);
  assert.ok(book >= 0 && small + 0.3 <= 1 + 1e-6, 'all of it within the day');
});
check('a tie comes after both of its ends, on its own day', () => {
  const { came } = make();
  came.door.came(DAYS);
  assert.ok(came.ties[0] >= came.things[1], 'before what it ties');
  assert.ok(came.ties[1] >= 2 && came.ties[1] < 3, 'on another day than its own');
  assert.equal(came.ties[2], came.things[3], 'one without a day comes with the later of its ends');
  came.door.moment(2);
  assert.deepEqual(tied(came), [true, false, true, true]);
  came.door.came({ ...DAYS, edges: [0] });
  assert.equal(came.ties[1], came.things[3], 'days of another list of ties are not used');
  came.door.came({ days: 3, nodes: DAYS.nodes });
  assert.equal(came.ties[1], came.things[3], 'without the days of ties they come with their ends');
});
check('a tie without a day between things without one was always there', () => {
  const { came } = make();
  came.door.came({ days: 3, nodes: [], edges: [-1, -1, -1, -1] });
  assert.ok(
    came.ties.every(t => t === ALWAYS),
    `${came.ties}`,
  );
  came.door.moment(-1);
  assert.deepEqual(tied(came), [true, true, true, true]);
});
check('what came on a day is new at its end, and no longer at the end of the next', () => {
  const { came } = make();
  came.door.came(DAYS);
  came.door.moment(1);
  assert.equal(came.isNew(0), 1);
  assert.equal(came.isNew(5), 0, 'what was always there is not new');
  came.door.moment(2);
  assert.equal(came.isNew(0), 0);
  assert.equal(came.isNew(3), 1);
});
check('a list is counted by the moment', () => {
  const { came } = make();
  came.door.came(DAYS);
  const all = came.list([0, 1, 2, 3, 4, 5]);
  const counted = [0, 1, 2, 3, null].map(at => (came.door.moment(at), came.upTo(all)));
  assert.deepEqual(counted, [1, 4, 5, 6, 6]);
});
check('afterwards it stands as it is now, and the drawing is told of every change once', () => {
  const { came, woken } = make(),
    told = [];
  came.onChange(what => told.push(what));
  came.door.came(DAYS);
  came.door.moment(1);
  came.door.moment(1);
  came.door.moment(null);
  assert.deepEqual(told, ['things', 'moment', 'moment']);
  assert.equal(woken(), 3);
  assert.equal(came.on, false);
  came.door.came(null);
  assert.ok(came.things.every(t => t === ALWAYS));
});
check('a note marked with no known day (null) stays absent during Days and returns when leaving Days', () => {
  const { came } = make();
  came.door.came({
    days: 3,
    nodes: [
      ['w-1', 0],
      ['c-1', 0],
      ['c-2', 0],
      ['w-2', 1],
      ['n-1', 2],
      ['old', null],
    ],
    edges: [0, 2, -1, 0],
  });
  assert.equal(came.things[5], UNKNOWN);
  came.door.moment(0);
  assert.deepEqual(there(came), [], 'undated note is not there at moment 0');
  came.door.moment(1);
  assert.deepEqual(there(came), ['w-1', 'c-1', 'c-2']);
  came.door.moment(2);
  assert.equal(came.there(5), 0);
  assert.equal(came.tieThere(2), 0, 'tie to an undated note stays hidden during Days');
  came.door.moment(3);
  assert.equal(came.there(5), 0, 'undated note stays hidden on the last dated day too');
  assert.equal(came.isNew(5), 0);
  came.door.moment(null);
  assert.equal(came.there(5), 1, 'undated note returns when leaving Days');
  assert.equal(came.tieThere(2), 1, 'tie to undated note returns when leaving Days');
});
console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
