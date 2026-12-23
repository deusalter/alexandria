#!/usr/bin/env node
// Formulas an agent writes (ui/graphs/formula.js): what they mean, what is refused and how it is said, and how fast
// they can beat.
import assert from 'node:assert/strict';
import { read, check, glsl, value, FUNCTIONS, FormulaError } from '../ui/graphs/formula.js';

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
const NAMES = { age: 'number', one: 'number', ember: 'colour', time: { kind: 'number', slide: 1, hi: 1000 } };
const PLACES = { age: 'A', one: 'O', time: 'T', ember: 'E' };
const is = (text, truths = {}) => (check(read(text), NAMES), value(read(text), truths));
const near = (a, b, by = 1e-6) => assert.ok(Math.abs(a - b) < by, `${a} is not ${b}`);
const refused = (text, words) =>
  assert.throws(
    () => check(read(text), NAMES),
    e => e instanceof FormulaError && words.test(e.message),
  );

test('arithmetic is read as it is written by hand', () => {
  near(is('1 + 2 * 3'), 7);
  near(is('(1 + 2) * 3'), 9);
  near(is('8 - 3 - 2'), 3);
  near(is('2 * 3 ^ 2'), 18);
  near(is('-2 ^ 2'), -4);
  near(is('1 / 4 / 2'), 0.125);
  near(is('7 % 4'), 3);
  near(is('.5 + 1e-1'), 0.6);
});
test('comparisons, and, or, not and a ? b : c', () => {
  near(is('1 < 2 and 3 < 2'), 0);
  near(is('1 < 2 or 3 < 2'), 1);
  near(is('1 + not 0'), 2);
  near(is('age > 0.5 ? 2 : age > 0.2 ? 3 : 4', { age: 0.3 }), 3);
});
test('dividing by nothing, and roots and powers of less than nothing, stay numbers', () => {
  for (const text of [
    '1 / 0',
    '1 % 0',
    '10 ^ 400',
    'sin(10 ^ 400)',
    '0.001 ^ -400',
    'sqrt(-1)',
    '(-2) ^ 0.5',
    'exp(1000)',
    'angle(0, 0)',
    'smoothstep(1, 1, 1)',
    'hump(0, 0, 0)',
  ])
    assert.ok(Number.isFinite(is(text)), text);
});
test('every function gives something for ordinary numbers, and is written as GLSL', () => {
  const part = { n: '0.4', c: 'ember', s: '0.3' };
  for (const [name, f] of Object.entries(FUNCTIONS)) {
    if (!/^[a-z]/.test(name)) continue;
    const parts = [...f.takes.matchAll(/([ncs])([?*]?)/g)].map(m => part[m[1]]);
    const text = ['and', 'or', 'not', 'if'].includes(name)
      ? { and: '1 and 0', or: '1 or 0', not: 'not 1', if: '1 ? 2 : 3' }[name]
      : `${name}(${parts.join(', ')})`;
    const got = is(text, { ember: [0.6, 0.1, 0.1] });
    assert.ok([].concat(got).every(Number.isFinite), `${text} gives ${got}`);
    assert.ok(!/undefined|NaN|\[object/.test(glsl(read(text), PLACES, NAMES)), text);
  }
});
test('what cannot be read is refused in words', () => {
  refused('', /line of text/);
  refused('age +', /ends too early/);
  refused('age; discard', /character 4/);
  refused('gl_FragCoord', /There is no “gl_FragCoord” here/);
  refused('texture(age, 1)', /There is no function “texture”/);
  refused('constructor', /There is no “constructor”/);
  refused('constructor(1)', /There is no function “constructor”/);
  // what a tree calls its own leaves is no function either
  for (const text of ['number()', 'number(1)', 'colour()', 'colour(1)', 'colour(#ff0000)', 'name(age)', 'number(texture)'])
    refused(text, /There is no function “(number|colour|name)”/);
  refused('1000000 * 1000000 * 1000000 * 1000000 * 1000000', /grow without end/);
  refused('(10 ^ 9) * (10 ^ 9) * (10 ^ 9) * (10 ^ 9)', /grow without end/);
  refused('__proto__', /There is no/);
  refused('mix(#112233, 1, 2)', /needs two numbers or two colours/);
  refused('ember * ember', /means nothing/);
  refused('sin(ember)', /should be a number/);
  refused('sin(1, 2)', /takes 1 parts, not 2/);
  refused('('.repeat(60) + '1' + ')'.repeat(60), /nested too deep/);
  refused('1' + ' + 1'.repeat(400), /at most/);
});
test('how often it can go up and down in a second is found before it is drawn', () => {
  const beat = text => check(read(text), NAMES).beat;
  // exactly, where that is plain
  near(beat('wave(time)'), 1);
  near(beat('sin(time * 6.2831853)'), 1, 1e-3);
  near(beat('wave(age * 40)'), 0);
  near(beat('step(0.5, wave(time * 3))'), 3);
  near(beat('fract(time * 3)'), 3);
  near(beat('time > 5 ? 1 : 0'), 0.5); // once up, and never down
  assert.ok(beat('ember * (0.8 + 0.2 * wave(time * 0.1 + one))') < 0.5);
  assert.ok(beat('clouds(age * 3, one * 3, time * 0.05) * wave(time * 0.1 + one) + 0.2 * wave(time * 0.3)') < 3);
  near(beat('step(0.5, wave(time * 2))'), 2);
  near(beat('hump(wave(time * 2), 0.5, 0.1)'), 4);
  near(beat('ramp(wave(time), #000000, #ffffff, #000000, #ffffff)'), 3);
  near(beat('pick(time * 4, #000000, #ffffff)'), 2);
  near(beat('lch(0.5, 0.3, time * 2)'), 2);
  near(beat('abs(fract(time * 2) - 0.5) * 2'), 2);
  near(beat('wave(time * 9) * 0.05'), 0); // too little to be seen
  // what only drifts does not flash, however much of it there is
  assert.ok(beat('light(ember, clamp(lightness(mix(ember, #3a4048, clouds(age * 3 + time * 0.03, one))) + 0.05 * wave(time * 0.1)))') < 1);
  assert.ok(beat('mix(#203040, #e0e8f0, 0.5 * hump(fract(age + time * 0.01) - 0.5, 0, 0.02) + 0.4 * clouds(one * 9, time * 0.05))') < 2.5);
});
const FLASHES = [
  // colours that are held, black and white in turn
  'ramp(wave(time), #000000, #000000, #ffffff, #ffffff, #000000, #000000, #ffffff, #ffffff, #000000, #000000, #ffffff, #ffffff, #000000)',
  // divided by what is true of a thing: small for some of them
  'abs((time * 2.9) % (0.2 + 0.8 * age) - 0.5)',
  '(abs((time * 10) % (0.2 + 9.8 * age) - 5) - 4.8) * 5',
  // eight greys further at once
  'pick(step(0.5, wave(time * 6)) * 8, #171717, #1f1f1f, #282828, #323232, #3c3c3c, #474747, #525252, #5d5d5d, #696969, #5d5d5d, #525252)',
  // a ramp in a ramp: past every number three times, not twice
  'ramp(lightness(ramp(time, #000000, #ffffff, #000000, #ffffff)), #000000, #ffffff, #000000, #ffffff)',
  // divided by less than nothing it leaps to the other side
  'abs((fract(time * 5.5) - 0.255) / (-1) - 0.245) * 0.105',
  // edges that change places
  'smoothstep(0.5, wave(time * 3), 0.7)',
  // two that go the same way, one of them in steps
  '(smoothstep(0, 0.2, wave(time)) + smoothstep(0.4, 0.6, wave(time)) + smoothstep(0.8, 1, wave(time)) - wave(time) * 3) * 0.8',
  '(lightness(ramp(wave(time), #000000, #000000, #303030, #303030, #777777, #777777, #bbbbbb, #bbbbbb, #ffffff)) - wave(time)) * 4',
  'wave(time * 4)',
  'wave(wave(time * 0.5) * 9)',
  'wave(smoothstep(0.5, 0.52, wave(time * 0.1)) * 10)',
  'fract(time * time)',
  'time % 0.1 > 0.05 ? 1 : 0',
  'noise(time * 5, 0)',
  'pick(time * 20, #000000, #ffffff)',
  'lch(0.5, 0.3, time * 5)',
  'random(time)',
  'wave(time * 2) * wave(time * 2 + 0.25)',
  'hump(fract(time * 2), 0.2, 0.05) + hump(fract(time * 2), 0.7, 0.05)',
  'max(step(0.9, wave(time * 2)), step(0.9, wave(time * 2 + 0.5)))',
  'mix(#000000, #ffffff, abs(sin(time * 12)))',
  'light(ember, wave(time * 3.2))',
  'ramp(wave(time * 2), #000000, #ffffff, #000000, #ffffff)',
  'sqrt(age) * wave(exp(time))',
  'floor(time * 8) % 2',
  'time - floor(time * 4) / 4', // as often as it leaps, up and down
  // what it is divided by may be next to nothing, for some thing or other
  'wave(time * 0.1 / age)',
  'wave(time * 0.1 / (age + 0.01))',
  'wave(time * 0.1 / (1 - 0.99))',
  'wave(time * 0.1 / (-0.005))',
  '(time * 0.1) % (1 - 0.995) > 0.0025 ? 1 : 0',
  'wave((0.1 ^ -5) * time * 0.0001)',
  'wave(sqrt(time * 1e-8) * 1e5)',
  'wave(1000 * angle(1e-7 * (time - 20), 1e-9))',
  // seldom, but then four times within one second
  '[0, 0.2, 0.4, 0.6]'
    .match(/[\d.]+/g)
    .map(at => `hump(time % 10, 5 + ${at}, 0.05)`)
    .join(' + '),
  '(time * 8) % 2 < 1 ? #000000 : #ffffff',
];
test('what flashes is found out, and what it finds is never less than what is seen', () => {
  for (const text of FLASHES) assert.ok(check(read(text), NAMES).beat > 3, `${text}: ${check(read(text), NAMES).beat}`);
  // counted: how often the formula truly goes up and down, by a tenth or more, in the worst of eight seconds
  const counted = tree => {
    let worst = 0;
    for (let s = 0; s < 8; s++) {
      let turns = 0,
        low = Infinity,
        high = -Infinity,
        up = null;
      for (let i = 0; i <= 600; i++) {
        const got = value(tree, { age: 0.3, one: 0.7, time: 20 + s + i / 600, ember: [0.6, 0.1, 0.1] }),
          v = Math.min(1, Math.max(0, Array.isArray(got) ? got[0] : got));
        low = Math.min(low, v);
        high = Math.max(high, v);
        if (up !== true && v > low + 0.1) ((turns += up === false), (up = true), (high = v));
        else if (up !== false && v < high - 0.1) ((turns += up === true), (up = false), (low = v));
      }
      worst = Math.max(worst, turns / 2);
    }
    return worst;
  };
  const inner = [
    'time * 0.4',
    'time * 1.3',
    'time * 2.6',
    'wave(time * 0.7) * 3',
    'fract(time) * 2',
    'smoothstep(0.4, 0.6, wave(time * 0.6)) * 4',
    'one + time',
  ];
  const outer = [
    'wave(X)',
    'sin(X)',
    'fract(X)',
    'hump(fract(X), 0.5, 0.1)',
    'abs(wave(X) - 0.5)',
    'X % 0.7',
    'noise(X, 3)',
    'ramp(fract(X), #000000, #ffffff, #000000, #ffffff)',
    'pick(X, #000000, #ffffff)',
    'step(0.5, wave(X))',
    'wave(X) * wave(X + 0.3)',
    'max(step(0.8, wave(X)), step(0.8, wave(X + 0.5)))',
    'light(ember, wave(X)) * wave(X * 2)',
    'angle(cos(X * 6), sin(X * 6))',
    'wave(X) ^ 3',
    'sqrt(wave(X))',
  ];
  for (const o of outer)
    for (const x of inner) {
      const text = o.replaceAll('X', `(${x})`),
        tree = read(text),
        found = check(tree, NAMES).beat,
        seen = counted(tree);
      assert.ok(seen <= found + 1, `${text}: seen ${seen}, found ${found}`); // one more where a second begins in the middle of one
    }
});
test('a short formula never becomes a long shader', () => {
  let ramp = 'age',
    held = 'age',
    chosen = 'age';
  for (let i = 0; i < 12; i++)
    ((ramp = `lightness(ramp(${ramp}, #000000, #ffffff, #000000, #ffffff))`),
      (held = `clamp(1, ${held}, 2)`),
      (chosen = `(${chosen} ? age : one)`));
  for (const text of [ramp, held, chosen]) assert.ok(glsl(read(text), PLACES, NAMES).length < 60 * text.length, text.slice(0, 40));
  refused(`ramp(age${', #000000'.repeat(17)})`, /at most 16 colours/);
  refused(`max(age${', one'.repeat(17)})`, /at most 16 numbers/);
  refused('age' + ' + one'.repeat(60), /too long a chain/);
  refused('-'.repeat(900) + 'age', /too long a chain/);
});

test('whatever is sent, it is read or refused in words', () => {
  for (const j of [null, undefined, {}, [], NaN, Infinity, () => 1, '#fff', 'toString', '1 2', '..', '1e999', '“age”', 'a'.repeat(5000)])
    refused(j, /.{8}/);
  const words = [
    'age',
    'ember',
    '(',
    ')',
    '+',
    '*',
    '?',
    ':',
    ',',
    'mix',
    '#112233',
    '1',
    '.5',
    'time',
    'wave(',
    'ramp(',
    '^',
    '-',
    'not',
    'and',
    '<',
    '%',
    '/',
    '1e9',
  ];
  let n = 1,
    good = 0;
  const pick = () => words[(n = (n * 48271) % 2147483647) % words.length];
  for (let i = 0; i < 20000; i++) {
    const text = Array.from({ length: 1 + (i % 9) }, pick).join(' ');
    try {
      const tree = read(text),
        kind = check(tree, NAMES).kind,
        v = [].concat(value(tree, { age: 0.3, one: 0.7, time: 12, ember: [0.6, 0.1, 0.1] }));
      assert.ok(v.length === (kind === 'colour' ? 3 : 1) && !v.some(Number.isNaN), `${text} is ${v}`);
      assert.ok(!/undefined|NaN|Infinity/.test(glsl(tree, PLACES, NAMES)), text);
      good++;
    } catch (e) {
      assert.ok(e instanceof FormulaError, `${text}: ${e.stack}`);
    }
  }
  assert.ok(good > 500, `only ${good} of them mean something`);
});

test('formulas nobody thought of do not flash more than is found either', () => {
  let seed = 20261222; // the same ones every time
  const next = () => (seed = (seed * 48271) % 2147483647) / 2147483647,
    one = list => list[Math.floor(next() * list.length)];
  const plain = () => one(['0.1', '0.5', '0.9', '2', '3', 'age', 'one', 'time', 'time * 0.3', 'time * 0.6', 'time * 1.4']);
  const forms = [
    'wave(A)|fract(A)|(A) % 0.3|hump(A, 0.5, 0.2)|smoothstep(0.3, 0.7, A)|step(0.5, A)|abs(A - 0.5)|sqrt(A)|(A) ^ 3|floor(A * 3) / 3',
    '(A + B)|(A - B)|(A) * (B)|(A) * 4|min(A, B)|max(A, B)|(A > 0.5 ? B : A)|mix(A, B, C)|A / (B + 0.4)|0.2 / (A)',
    'abs(fract(A) - 0.5)|dist(fract(A) - 0.5, B)|lightness(ramp(A, #000000, ember, #ffffff, #304060))|lightness(ember * (A) + #203040)',
    'lightness(mix(light(ember, A), ember, B))|lightness(pick(A, ember, #ffffff, #102030))|lightness(A > 0.5 ? ember : light(ember, B))',
    'noise(A, B)|clouds(A, 0.5)|sin(A)|angle(A - 0.5, B - 0.5)|dist(A - 0.5, B - 0.3)|random(floor(A))|line(A, 8)|(A) ^ -2',
    'smoothstep(A, B, C)|hump(A, B, C)|(A) % (0.2 + 0.8 * age)|step(A, B)|clamp(A, B, C)|smoothstep(0, 0.2, A) + smoothstep(0.8, 1, A) - B',
    'lightness(ramp(A, #000000, #000000, #808080, #808080, #ffffff, #000000, #000000))|lightness(pick((A) * 8, #171717, #282828, #3c3c3c, #525252, #696969))',
  ].flatMap(row => row.split('|'));
  const make = deep => (deep ? one(forms).replace(/\b[ABC]\b/g, () => make(deep - 1)) : plain());
  let allowed = 0;
  for (let i = 0; i < 900; i++) {
    const text = make(1 + (i % 3));
    let tree, found;
    try {
      tree = read(text);
      found = check(tree, NAMES).beat;
    } catch {
      continue; // refused for another reason
    }
    if (!text.includes('time') || found > 3) continue;
    allowed++;
    const at = [],
      truths = { age: one([0, 1, next()]), one: one([0, 1, next()]), ember: [0.6, 0.1, 0.1] },
      from = next() * 200;
    let low = Infinity,
      high = -Infinity,
      up = null;
    for (let k = 0; k <= 720; k++) {
      const v = Math.min(1, Math.max(0, value(tree, { ...truths, time: from + k / 180 })));
      low = Math.min(low, v);
      high = Math.max(high, v);
      if (up !== true && v > low + 0.1) (at.push(k), (up = true), (high = v));
      else if (up !== false && v < high - 0.1) (at.push(k), (up = false), (low = v));
    }
    const most = Math.max(0, ...at.map((k, a) => at.filter((l, b) => b >= a && l - k < 178).length));
    assert.ok(Math.floor(most / 2) <= found + 0.5, `${text}: seen ${Math.floor(most / 2)}, found ${found}`);
  }
  assert.ok(allowed > 300, `${allowed} is too few to say anything`);
});
console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
