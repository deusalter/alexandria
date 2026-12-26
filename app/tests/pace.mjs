#!/usr/bin/env node
// How finely a graph is drawn while it moves (ui/graphs/pace.js), on computers of different strength.
import assert from 'node:assert/strict';
import { createPace } from '../ui/graphs/pace.js';

let failed = 0;
const test = (name, fn) => {
  try {
    fn();
    console.log(`PASS: ${name}`);
  } catch (e) {
    failed++;
    console.log(`FAIL: ${name} — ${String(e?.message || e).replace(/\s+/g, ' ')}`);
  }
};

/** A computer that takes `full` ms for every pixel and `fixed` ms whatever it draws, on a screen that shows a picture every `beat` ms. */
function computer({ full, fixed = 0, beat = 16.67 }) {
  const pace = createPace();
  let now = 0;
  return {
    pace,
    busy: ms => (fixed = ms), // with something else, from now on
    shows: ms => (beat = ms), // the screen: a picture every so often, from now on
    pass: ms => (now += ms),
    /** Draws for so many seconds: pictures a second in the last of them. */
    draw(how, seconds, hitch = 0) {
      const from = now,
        shown = [];
      let first = true;
      while (now - from < seconds * 1000) {
        const cost = fixed + full * pace.grain(how) ** 2 + (hitch && shown.length % 7 === 3 ? hitch : 0),
          took = Math.ceil(cost / beat - 1e-9) * beat;
        now += took;
        pace.took(first ? 16.67 : took, how, now);
        first = false;
        shown.push(now);
      }
      return shown.filter(t => t > now - 1000).length;
    },
  };
}

test('a strong computer always draws every pixel', () => {
  const c = computer({ full: 4 });
  c.draw('travels', 5);
  c.draw('drifts', 5);
  assert.deepEqual([c.pace.grain('travels'), c.pace.grain('drifts')], [1, 1]);
});
test('a weak one draws fewer while the camera travels, and holds sixty a second', () => {
  const c = computer({ full: 31 });
  assert.ok(c.draw('travels', 2) >= 58);
  assert.equal(c.pace.grain('travels'), 0.64);
  assert.equal(c.pace.grain('still'), 1);
});
test('a very weak one is as quick after a second, not after four', () => {
  const c = computer({ full: 90 });
  assert.ok(c.draw('travels', 2.2) >= 58);
  assert.equal(c.pace.grain('travels'), 0.4);
});
test('what only drifts keeps all of them, unless it would stand almost still', () => {
  const c = computer({ full: 60 });
  c.draw('travels', 2);
  c.draw('drifts', 5);
  assert.ok(c.pace.grain('travels') < 1);
  assert.equal(c.pace.grain('drifts'), 1);
  const d = computer({ full: 100 });
  assert.ok(d.draw('drifts', 5) >= 14);
  assert.ok(d.pace.grain('drifts') >= 0.8);
});
test('where fewer pixels do not help, all of them are drawn', () => {
  const c = computer({ full: 1, fixed: 40 });
  c.draw('travels', 6);
  assert.equal(c.pace.grain('travels'), 1);
});
test('a busy moment does not bring every pixel back while they are what takes the time', () => {
  const c = computer({ full: 45 });
  c.draw('travels', 2);
  c.busy(30);
  c.draw('travels', 1);
  c.busy(0);
  assert.ok(c.draw('travels', 2) >= 58);
  assert.ok(c.pace.grain('travels') < 1);
});
test('one that was busy just when fewer pixels were tried is quick again after seconds, not after a minute', () => {
  const c = computer({ full: 45 });
  c.draw('travels', 0.7);
  c.busy(34);
  c.draw('travels', 1.5);
  c.busy(0);
  c.draw('travels', 8);
  assert.ok(c.draw('travels', 1.5) >= 58);
});
test('one that was seen to be slow while only the birds drifted begins a journey with fewer', () => {
  const c = computer({ full: 60 });
  c.draw('drifts', 3);
  assert.ok(c.draw('travels', 1) >= 55);
  assert.equal(c.pace.grain('drifts'), 1);
  const d = computer({ full: 14 });
  d.draw('drifts', 3);
  d.draw('travels', 0.1);
  assert.equal(d.pace.grain('travels'), 1);
});
test('a screen that shows thirty pictures a second is not a weak computer', () => {
  const c = computer({ full: 5, beat: 33.33 });
  c.draw('travels', 8);
  assert.equal(c.pace.grain('travels'), 1);
});
test('one picture that comes late changes nothing', () => {
  const c = computer({ full: 5 });
  c.draw('travels', 6, 120);
  assert.ok(c.pace.grain('travels') >= 0.8, 'every seventh late');
  const d = computer({ full: 5 });
  d.draw('travels', 0.5);
  d.pace.took(200, 'travels', 600);
  d.draw('travels', 0.5);
  assert.equal(d.pace.grain('travels'), 1);
});
test('a computer that was only busy for a while finds back to every pixel', () => {
  const c = computer({ full: 5 });
  for (let i = 0; i < 25; i++) c.pace.took(40, 'travels', i * 40);
  assert.ok(c.pace.grain('travels') < 1);
  for (let i = 0; i < 6; i++) {
    c.pass(300000);
    c.draw('still', 0.1);
    c.draw('travels', 1);
  }
  assert.equal(c.pace.grain('travels'), 1);
});
test('a weak one that is tried finer now and then stutters for a moment only', () => {
  const c = computer({ full: 31 });
  c.draw('travels', 2);
  for (let i = 0; i < 4; i++) {
    c.pass(2000000);
    c.draw('still', 0.1);
    assert.ok(c.draw('travels', 2) >= 58, `time ${i + 1}`);
  }
});
test('a weak one whose screen goes down to thirty a second, as on battery, has every pixel again: fewer do not help there', () => {
  const c = computer({ full: 31 });
  c.draw('travels', 4);
  assert.ok(c.pace.grain('travels') < 1);
  c.shows(33.33);
  let whole = 0;
  for (let i = 0; i < 60; i++) {
    c.draw('travels', 1);
    if (i >= 10 && c.pace.grain('travels') === 1) whole++;
  }
  assert.ok(whole >= 42, `${whole} seconds of 50 with every pixel`);
  c.shows(16.67);
  c.draw('travels', 90);
  assert.ok(c.draw('travels', 2) >= 58, 'and is as quick as before when the screen is');
});
test('also when each journey is short', () => {
  const c = computer({ full: 31 });
  c.draw('travels', 4);
  c.shows(33.33);
  for (let i = 0; i < 12; i++) {
    c.draw('still', 0.1);
    c.draw('travels', 1.2);
  }
  assert.equal(c.pace.grain('travels'), 1);
});
test('a very weak one keeps fewer pixels on such a screen: there they still help', () => {
  const c = computer({ full: 60 });
  c.draw('travels', 5);
  c.shows(33.33);
  c.draw('travels', 12);
  for (let i = 0; i < 20; i++) {
    assert.ok(c.draw('travels', 2) >= 29);
    assert.ok(c.pace.grain('travels') < 1);
  }
});
console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
