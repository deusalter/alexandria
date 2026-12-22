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
const NAMES = { age: 'number', one: 'number', ember: 'colour', time: { kind: 'number', rate: 1, most: 1000 } };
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
  for (const text of ['1 / 0', '1 % 0', 'sqrt(-1)', '(-2) ^ 0.5', 'exp(1000)', 'angle(0, 0)', 'smoothstep(1, 1, 1)', 'hump(0, 0, 0)'])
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
  near(beat('time > 5 ? 1 : 0'), 0);
  near(beat('ember * (0.8 + 0.2 * wave(time * 0.1 + one))'), 0.1);
  near(beat('step(0.5, wave(time * 2))'), 2);
  near(beat('hump(wave(time * 2), 0.5, 0.1)'), 4);
  near(beat('ramp(wave(time), #000000, #ffffff, #000000, #ffffff)'), 3);
  near(beat('pick(time * 4, #000000, #ffffff)'), 2);
  near(beat('lch(0.5, 0.3, time * 2)'), 2);
});
const FLASHES = [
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
process.exit(failed ? 1 : 0);
