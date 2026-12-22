#!/usr/bin/env node
// Unit test for app/ui/graphs/years.js and year-range validation in server vocabularies.
import assert from 'node:assert/strict';
import { yearScale, todayYear, parseYear, MAX_STEPS } from '../ui/graphs/years.js';
import { validateDirectives } from '../server/vocab/validate.mjs';

let failed = 0;
function check(name, fn) {
  try {
    fn();
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`FAIL: ${name} — ${err?.message || err}`);
  }
}

check('parseYear handles numbers, Dates, ISO strings, and rejects invalid inputs', () => {
  assert.equal(parseYear(2026), 2026);
  assert.equal(parseYear(2027.9), 2027);
  assert.equal(parseYear(new Date('2027-01-15T12:00:00Z')), 2027);
  assert.equal(parseYear('2027-01-01'), 2027);
  assert.equal(parseYear(null), null);
  assert.equal(parseYear(undefined), null);
  assert.equal(parseYear(NaN), null);
});

check('todayYear never falls behind a faked future clock', () => {
  assert.equal(todayYear('2026-12-21', new Date('2027-01-15T12:00:00Z')), 2027);
  assert.equal(todayYear('2026-12-21', new Date('2026-06-01T12:00:00Z')), 2026);
  assert.equal(todayYear(null, new Date('2031-03-04T00:00:00Z')), 2031);
});

check('empty, zero, negative, and missing years do not stretch the scale', () => {
  const empty = yearScale([], '2026-12-21');
  assert.equal(empty.first, 2026);
  assert.equal(empty.last, 2026);
  assert.equal(empty.single, true);
  assert.equal(empty.steps.length, 1);
  assert.equal(empty.stepOf(0), 0);

  const zeros = yearScale([0, null, undefined, NaN, -370, 0], '2026-12-21');
  assert.equal(zeros.first, 2026);
  assert.equal(zeros.last, 2026);
  assert.equal(zeros.single, true);

  const mixed = yearScale([0, null, -370, 2026, 0, undefined], '2026-12-21');
  assert.equal(mixed.first, 2026);
  assert.equal(mixed.last, 2026);
  assert.equal(mixed.single, true);
  assert.match(mixed.refusal, /2026/);
});

check('single-year archive has single=true, one step, and a plain refusal', () => {
  const ys = yearScale(new Uint16Array([2026, 2026, 2026]), '2026-09-01');
  assert.equal(ys.first, 2026);
  assert.equal(ys.last, 2026);
  assert.equal(ys.span, 1);
  assert.equal(ys.single, true);
  assert.equal(ys.steps.length, 1);
  assert.equal(ys.steps[0].label, '2026');
  assert.equal(ys.norm(2026), 1);
  assert.ok(ys.refusal.length > 10);
});

check('sixteen-year span yields one year per step', () => {
  const ys = yearScale([2011, 2018, 2026], '2026-12-21');
  assert.equal(ys.first, 2011);
  assert.equal(ys.last, 2026);
  assert.equal(ys.single, false);
  assert.equal(ys.steps.length, 16);
  assert.equal(ys.stepSize, 1);
  assert.equal(ys.stepOf(2011), 0);
  assert.equal(ys.stepOf(2015), 4);
  assert.equal(ys.stepOf(2026), 15);
  assert.equal(ys.recentFrom, 2025);
});

check('thirty-year archive groups into at most sixteen contiguous steps', () => {
  const ys = yearScale([1997, 2010, 2026], '2026-12-21');
  assert.equal(ys.first, 1997);
  assert.equal(ys.last, 2026);
  assert.equal(ys.single, false);
  assert.ok(ys.steps.length >= 2 && ys.steps.length <= MAX_STEPS, `got ${ys.steps.length} steps`);
  assert.equal(ys.steps[0].from, 1997);
  assert.equal(ys.steps[ys.steps.length - 1].to, 2026);
  for (let i = 1; i < ys.steps.length; i++) {
    assert.equal(ys.steps[i].from, ys.steps[i - 1].to + 1, 'steps must be contiguous');
  }
  assert.equal(ys.stepOf(1997), 0);
  assert.equal(ys.stepOf(2026), ys.steps.length - 1);
  assert.equal(ys.stepOf(0), 0);
});

check('multi-century archive never ends before today and stays within sixteen steps', () => {
  const ys = yearScale(new Uint16Array([0, 1643, 1851, 1899]), '2026-12-21');
  assert.equal(ys.first, 1643);
  assert.equal(ys.last, 2026);
  assert.equal(ys.single, false);
  assert.ok(ys.steps.length <= MAX_STEPS);
  assert.equal(ys.steps[0].from, 1643);
  assert.equal(ys.steps[ys.steps.length - 1].to, 2026);
  assert.equal(ys.stepOf(1643), 0);
  assert.equal(ys.stepOf(2026), ys.steps.length - 1);
});

check('faked clock in January 2027 and later advances last year automatically', () => {
  const jan2027 = new Date('2027-01-15T12:00:00Z');
  const ys2026 = yearScale([2026], jan2027);
  assert.equal(ys2026.first, 2026);
  assert.equal(ys2026.last, 2027);
  assert.equal(ys2026.single, false);
  assert.equal(ys2026.steps.length, 2);
  assert.equal(ys2026.recentFrom, 2026);

  const ys2027Only = yearScale([2027], jan2027);
  assert.equal(ys2027Only.first, 2027);
  assert.equal(ys2027Only.last, 2027);
  assert.equal(ys2027Only.single, true);

  const ys2031 = yearScale([2011, 2026], new Date('2031-04-01T00:00:00Z'));
  assert.equal(ys2031.first, 2011);
  assert.equal(ys2031.last, 2031);
  assert.ok(ys2031.steps.length <= MAX_STEPS);
  assert.equal(ys2031.steps[ys2031.steps.length - 1].to, 2031);
});

check('clamp and norm handle boundary and out-of-range years cleanly', () => {
  const ys = yearScale([2000, 2026], '2026-12-21');
  assert.equal(ys.clamp(1950), 2000);
  assert.equal(ys.clamp(2050), 2026);
  assert.equal(ys.clamp(2013.4), 2013);
  assert.equal(ys.norm(2000), 0);
  assert.equal(ys.norm(2013), 0.5);
  assert.equal(ys.norm(2026), 1);
});

check('server vocab validation allows archive years beyond 2011–2026 while keeping older replies valid', () => {
  for (const [graph, list] of [
    ['planet', [
      { verb: 'years', target: null, params: { from: 2011, to: 2026 }, reason: 'Prior valid range.' },
      { verb: 'years', target: null, params: { from: 1997, to: 2027 }, reason: 'Thirty-year span into 2027.' },
    ]],
    ['cloisonne', [
      { verb: 'time', target: null, params: { year: 2018 }, reason: 'Prior valid year.' },
      { verb: 'time', target: null, params: { sweep: [1997, 2027], over: 6 }, reason: 'Sweep into 2027.' },
    ]],
    ['celestial', [
      { verb: 'epoch', target: null, params: { year: 2022 }, reason: 'Prior valid epoch.' },
      { verb: 'epoch', target: null, params: { year: 2027 }, reason: 'Epoch in 2027.' },
    ]],
  ]) {
    const res = validateDirectives(list, { scope: 'graph', graph, agent: 'claude' });
    assert.equal(res.ok, true, `${graph} failed: ${JSON.stringify(res.refused)}`);
    assert.equal(res.valid.length, list.length);
  }
});

if (failed > 0) {
  console.log(`\n${failed} failed`);
  process.exit(1);
}
console.log('All graph-years checks passed.');
