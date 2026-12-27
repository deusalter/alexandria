// Every reader has a known itinerary. Advance the clock, never wait for it.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { readingClock, readingDay, wordsCovered } from '../server/reading/clock.mjs';
import { openClock, sessions } from '../server/reading/sessions.mjs';
import { wordsIn } from '../ui/studio/count.js';
import { resetAtomicFsHooks, setAtomicFsHooks } from '../server/fs-atomic.mjs';

process.env.TZ = 'America/New_York';
const page = (from, n = 240, more) => ({ book: 'w-walden', chapter: 't-ponds', from, to: from + n, ...more });
const sum = (rows, key) => rows.reduce((n, r) => n + r[key], 0);
const close = (name, actual, expected) => assert.ok(Math.abs(actual - expected) <= expected * .05, name + ' got ' + actual + ', expected ' + expected);
function reader(date = '2026-04-12T22:00:00Z') {
  let t = Date.parse(date);
  const rows = new Map(), now = () => t;
  const observe = readingClock({ now, save: (row, withdraw) => withdraw ? rows.delete(row.id) : rows.set(row.id, row) });
  const see = (event, view, win = 'one') => observe(win, event, view);
  const pass = seconds => { t += seconds * 1000; };
  function read(seconds, win) {
    while (seconds >= 5) { pass(5); see('pulse', null, win); seconds -= 5; }
    pass(seconds);
  }
  function truth(name, seconds, words, pace) {
    const all = [...rows.values()];
    close(name + ' time', sum(all, 'seconds'), seconds);
    close(name + ' words', sum(all, 'words'), words);
    if (pace) close(name + ' pace', sum(all, 'paceWords') * 60 / sum(all, 'paceSeconds'), pace);
    console.log('PASS', name);
    return all;
  }
  return { now, pass, read, see, truth };
}

for (const [name, n, rate, hard] of [
  ['steady', 230, 230], ['slow with a hard page', 150, 75, true], ['narrow', 80, 240],
  ['facing pages', 600, 300], ['no spaces', wordsIn('日本語の本'.repeat(36)), 180],
]) {
  const { see, read, truth } = reader();
  let seconds = 0;
  see('focus', page(0, n));
  for (let i = 0; i < 8; i++) {
    const time = n * 60 / rate * (hard && i === 5 ? 1.9 : 1);
    read(time); seconds += time;
    see('move', page(n * (i + 1), n));
  }
  see('blur');
  const rows = truth(name, seconds, n * 8, 8 * n * 60 / seconds);
  assert.equal(rows.length, 1);
  close(name + ' pages', rows[0].pages, n * 8 / 250);
}
{
  const { see, read, truth } = reader();
  see('focus', page(0, 300, { pages: 1.5 }));
  for (let i = 1; i <= 30; i++) { read(10); see('move', page(i * 40, 300, { pages: 1.5 })); }
  see('blur');
  close('printed pages', truth('scrolling with overlap', 300, 1200, 240)[0].pages, 6);
}
for (const [name, away] of [['got up', 2400], ['fell asleep', 8 * 3600]]) {
  const { see, read, truth } = reader();
  see('focus', page(0)); read(80); see('move', page(240));
  read(80); read(away);
  const before = truth(name, 160, 480, 180);
  assert.equal(before.at(-1).end, '2026-04-12T22:02:40.000Z');
  see('move', page(480)); read(80); see('end');
  truth(name + ' and came back', 240, 720, 180);
}
{
  const { see, read, pass, truth } = reader();
  see('focus', page(0)); read(60); see('move', page(240));
  for (let i = 1; i <= 10; i++) {
    read(30); see('blur'); pass(480); see('focus', page(i * 240));
    read(30); see('move', page((i + 1) * 240));
  }
  see('blur');
  truth('tabbed out ten times', 660, 2640, 240);
}
{
  const { see, read, pass, truth } = reader();
  see('focus', page(0)); read(60); see('move', page(240));
  read(25); pass(3600); see('pulse'); read(35); see('end');
  truth('computer slept without warning', 120, 480, 240);
}
{
  const { see, read, truth } = reader();
  see('focus', page(0)); read(30); see('focus', page(0), 'two'); see('blur');
  read(30, 'two'); see('move', page(240), 'two'); see('move', page(480));
  read(60, 'two'); see('end', null, 'two');
  truth('two windows and a late blur', 120, 480, 240);
}
{
  const { see, read, truth } = reader();
  see('focus', page(0, 600));
  for (let i = 1; i <= 12; i++) { read(24); see('move', page(i * 600, 600)); }
  for (let i = 1; i <= 20; i++) { read(.5); see('jump', page(i * 5000)); }
  see('blur');
  truth('1500 words a minute, leafing and contents', 0, 0);
}
{
  const { see, read, truth } = reader();
  see('focus', page(0)); read(1); see('jump', page(9000)); read(60); see('end');
  see('focus', page(0)); read(60); see('move', page(240)); read(60); see('jump', page(0)); read(60); see('end');
  assert.equal(wordsCovered(truth('end first and one page twice', 240, 960, 240)), 720);
}
{
  const { see, read, truth } = reader();
  see('focus', page(0)); read(60); see('move', page(240)); read(30);
  see('move', page(240, 240, { kind: 'aside' })); read(600); see('move', page(240)); read(30);
  see('end'); see('focus', page(480, 240, { kind: 'listen' })); read(90); see('end');
  const rows = truth('bounded dictionary or note, then listening', 330, 720);
  assert.equal(sum(rows.filter(r => r.kind === 'aside'), 'seconds'), 120);
  assert.equal(sum(rows.filter(r => r.kind === 'listen'), 'paceSeconds'), 90);
  assert.equal(sum(rows.filter(r => r.kind === 'read'), 'paceSeconds'), 90);
}
for (const [time, day] of [['2026-01-01T04:59:30Z', '2025-12-31'], ['2026-03-08T06:59:30Z', '2026-03-07'], ['2026-11-01T05:59:30Z', '2026-10-31']]) {
  const { now, see, read, truth } = reader(time);
  see('focus', page(0)); read(60); see('end');
  truth('midnight or summer time ' + day, 60, 240, 240);
  assert.equal(readingDay(now()), day);
}
assert.equal(readingDay('2026-11-01T09:00:00Z'), '2026-11-01');

{
  const { see, read, truth } = reader();
  see('focus', page(0, 10)); read(30); see('move', page(10, 600));
  read(40 * 60); see('move', page(610, 600)); see('blur');
  const [row] = truth('a slow opening never teaches a forty-minute absence', 30 + 600 * 60 / 220, 610);
  assert.equal(row.paceSeconds, 30);
}
for (const event of ['blur', 'end']) {
  const { see, read, truth } = reader();
  see('focus', page(0, 220)); read(60); see(event, page(0, 220)); read(200);
  truth(event + ' with a view still stops', 60, 220);
}
{
  const { see, read, pass, truth } = reader();
  see('focus', page(0, 100, { kind: 'aside' }));
  for (let i = 0; i < 6; i++) { read(40); pass(300); see('pulse'); }
  truth('several sleeps during one note', 120, 0);
}
{
  const { see, read, truth } = reader();
  see('focus', page(0)); read(30); see('move', page(0, 480)); read(90); see('end');
  truth('widening the window', 120, 480, 240);
}
{
  // Shared spread: ending chapter on the left (100 words), opening next chapter on the right (200 words),
  // turning forward to page 2 of the next chapter splits elapsed time proportionally to each chapter.
  const rows = new Map();
  let t = Date.parse('2026-04-06T20:00:00Z');
  const clock = readingClock({ now: () => t, save: (r, drop) => drop ? rows.delete(r.id) : rows.set(r.id, r) });
  const pass = (s) => { t += s * 1000; };
  const read = (s) => { for (let i = 0; i < s; i += 10) { pass(Math.min(10, s - i)); clock('one', 'pulse'); } };
  const shared = { book: 'b1', chapter: 'c1', from: 500, to: 600, also: { book: 'b1', chapter: 'c2', from: 0, to: 200 } };
  clock('one', 'focus', shared);
  read(60);
  clock('one', 'move', { book: 'b1', chapter: 'c2', from: 200, to: 440 });
  read(60);
  clock('one', 'end');
  const saved = [...rows.values()];
  const c1 = saved.find((r) => r.chapter === 'c1');
  const c2 = saved.find((r) => r.chapter === 'c2');
  assert.ok(c1 && c2, 'both chapters recorded');
  assert.equal(c1.words, 100);
  assert.equal(Math.round(c1.seconds), 20);
  assert.equal(c2.words, 440);
  assert.equal(Math.round(c2.seconds), 100);
  console.log('PASS shared spread splits reading time across both chapters and continues into the next');
}
const root = await fs.mkdtemp(path.join(os.tmpdir(), 'reading-'));
try {
  const { now, pass } = reader('2026-04-30T23:59:30Z');
  const clock = await openClock(root, now), see = (...args) => clock.observe('one', ...args);
  const wait = n => { for (let i = 0; i < n; i += 10) { pass(10); see('pulse'); } };
  assert.deepEqual(await sessions(root), []);
  see('focus', { ...page(0), text: 'private words' }); wait(40); await clock.flush();
  const [row] = await sessions(root);
  assert.equal(row.seconds, 40);
  const file = path.join(root, 'reading/sessions/2026-04.jsonl');
  await fs.appendFile(file, 'unreadable line\n');
  wait(20); see('move', page(240)); wait(60); see('end'); await clock.flush();
  const saved = await fs.readFile(file, 'utf8');
  assert.ok(!saved.includes('private words') && saved.endsWith('unreadable line\n'));
  assert.equal(saved.trim().split('\n').length, 2);
  const [final] = await sessions(root);
  assert.equal(final.id, row.id);
  assert.equal(final.seconds, 120);
  assert.equal(final.words, 480);
  console.log('PASS a crash, one line across months, no text, unknown lines survive');
  const again = await openClock(root, now);
  setAtomicFsHooks({ writeAll: async () => { throw Object.assign(new Error('full'), { code: 'ENOSPC' }); } });
  again.observe('one', 'focus', page(480)); pass(20); again.observe('one', 'blur');
  await assert.rejects(again.flush(), { code: 'ENOSPC' });
  resetAtomicFsHooks();
  await again.flush();
  const restored = await sessions(root);
  assert.equal(restored.length, 2);
  assert.equal(restored[1].words, 80);
  console.log('PASS failed save retried and personal pace learned after restart');
  const big = await openClock(root, now);
  big.observe('one', 'focus', page(0, 1200));
  for (let i = 0; i < 4; i++) { pass(10); big.observe('one', 'pulse'); }
  await big.flush();
  assert.equal((await sessions(root)).at(-1).seconds, 40);
  pass(8); big.observe('one', 'move', page(1200, 1200)); await big.flush();
  assert.deepEqual(await sessions(root), restored);
  big.observe('one', 'focus', page(1200, 1200));
  pass(20); big.observe('one', 'jump', page(9000)); await big.flush();
  assert.equal((await sessions(root)).at(-1).seconds, 20);
  console.log('PASS large spreads checkpoint before a minute, retract skimming and keep time before jumps');
  await fs.symlink(file, path.join(root, 'reading/sessions/2026-06.jsonl')).then(
    () => assert.rejects(sessions(root), /Expected a reading file/),
    e => { if (e.code !== 'EPERM') throw e; });
} finally {
  resetAtomicFsHooks();
  await fs.rm(root, { recursive: true, force: true });
}
console.log('Reading clock: all passed');
