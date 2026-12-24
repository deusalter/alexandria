// The names, the order and the purpose of chapters that were changed in two places: only what was changed here counts.
import assert from 'node:assert/strict';
import { mergeOrder } from '../ui/studio/merge.js';

let failed = 0;
const check = (name, fn) => { try { fn(); console.log('PASS: ' + name); } catch (err) { failed++; console.log(`FAIL: ${name} — ${String(err?.message || err).replace(/\s+/g, ' ').trim()}`); } };
const c = (n, title, more) => ({ summary: '', target: null, n, title, ...more }), p = (part, title) => ({ part, title });
const was = [p(1, 'Out'), c(1, 'Quay'), c(2, 'Toll'), c(3, 'Sea')];
const names = (r) => r.order.map((e) => (e.n != null ? e.n : 'p' + e.part) + ' ' + e.title);
const having = (list, n, more) => list.map((e) => e.n === n ? { ...e, ...more } : e);

check('nothing changed here: it is as the archive has it', () => {
  const theirs = [c(3, 'Sea'), p(1, 'Outward'), c(1, 'Quay', { summary: 'They arrive.' }), c(4, 'New')];
  assert.deepEqual(mergeOrder(was, was, theirs), { order: theirs, clash: [], parts: false });
});
check('nothing changed there: it is as you have it', () => {
  const mine = [c(3, 'The sea'), p(1, 'Out'), c(1, 'Quay', { target: 900 }), c(5, 'Mine')];
  assert.deepEqual(mergeOrder(was, mine, was), { order: mine, clash: [], parts: false });
});
check('a name there and a summary here, also of one chapter: both stand', () => {
  const r = mergeOrder(was, having(was, 1, { summary: 'They arrive.' }), having(having(was, 1, { title: 'The Quay' }), 2, { title: 'The Toll House' }));
  assert.deepEqual([names(r), r.order[1].summary, r.clash], [['p1 Out', '1 The Quay', '2 The Toll House', '3 Sea'], 'They arrive.', []]);
});
check('two names for one: yours stands, and it is told', () => {
  const r = mergeOrder(was, having(was, 2, { title: 'Mine' }), having(was, 2, { title: 'Theirs' }));
  assert.deepEqual([names(r)[2], r.clash, r.parts], ['2 Mine', [2], false]);
  const q = mergeOrder(was, [p(1, 'Mine'), ...was.slice(1)], [p(1, 'Theirs'), ...was.slice(1)]);
  assert.deepEqual([names(q)[0], q.clash, q.parts], ['p1 Mine', [], true]);
  assert.deepEqual(mergeOrder(was, having(was, 2, { title: 'Same' }), having(was, 2, { title: 'Same' })).clash, []);
});
check('moved there and added here, and the other way round', () => {
  const moved = [was[0], was[3], was[1], was[2]], added = [was[0], was[1], c(4, 'Added'), was[2], was[3]];
  assert.deepEqual(names(mergeOrder(was, added, moved)), ['p1 Out', '3 Sea', '1 Quay', '4 Added', '2 Toll']);
  assert.deepEqual(names(mergeOrder(was, moved, added)), ['p1 Out', '3 Sea', '1 Quay', '4 Added', '2 Toll']);
  assert.deepEqual(names(mergeOrder(was, [...was, c(4, 'Last')], [c(5, 'First'), ...was])), ['5 First', 'p1 Out', '1 Quay', '2 Toll', '3 Sea', '4 Last']);
});
check('removed on one side: it goes, unless the other has written in it', () => {
  const without = was.filter((e) => e.n !== 2);
  assert.deepEqual(names(mergeOrder(was, without, was)), ['p1 Out', '1 Quay', '3 Sea']);
  assert.deepEqual(names(mergeOrder(was, was, without)), ['p1 Out', '1 Quay', '3 Sea']);
  assert.deepEqual(names(mergeOrder(was, without, was, { changed: (n) => n === 2 })), ['p1 Out', '1 Quay', '2 Toll', '3 Sea']);
  assert.deepEqual(names(mergeOrder(was, was, without, { wrote: (n) => n === 2 })), ['p1 Out', '1 Quay', '2 Toll', '3 Sea']);
  assert.deepEqual(names(mergeOrder(was, without, having(was, 2, { title: 'The Toll House' }))), ['p1 Out', '1 Quay', '2 The Toll House', '3 Sea']);
});
console.log('failed: ' + failed);
process.exit(failed ? 1 : 0);
