#!/usr/bin/env node
// Formulas an agent writes (ui/graphs/formula.js) and the compositions made of them (ui/graphs/composed.js): what they
// mean, what is refused and how it is said, and that nothing an agent wrote reaches the shader as it was written.
import assert from 'node:assert/strict';
import { read, check, glsl, value, FUNCTIONS, FormulaError } from '../ui/graphs/formula.js';
import { compose, into, facts, lettering, PARTS } from '../ui/graphs/composed.js';
import { ask, again, vocabulary } from '../ui/graphs/telling.js';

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
const refused = (text, words) => assert.throws(() => check(read(text), NAMES), e => e instanceof FormulaError && words.test(e.message));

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
  for (const text of ['1 / 0', '1 % 0', 'sqrt(-1)', '(-2) ^ 0.5', 'exp(1000)', 'angle(0, 0)', 'smoothstep(1, 1, 1)', 'hump(0, 0, 0)']) assert.ok(Number.isFinite(is(text)), text);
});
test('every function gives something for ordinary numbers, and is written as GLSL', () => {
  const part = { n: '0.4', c: 'ember', s: '0.3' };
  for (const [name, f] of Object.entries(FUNCTIONS)) {
    if (!/^[a-z]/.test(name)) continue;
    const parts = [...f.takes.matchAll(/([ncs])([?*]?)/g)].map(m => part[m[1]]);
    const text = ['and', 'or', 'not', 'if'].includes(name) ? { and: '1 and 0', or: '1 or 0', not: 'not 1', if: '1 ? 2 : 3' }[name] : `${name}(${parts.join(', ')})`;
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
test('how fast it beats is found before it is drawn', () => {
  const beat = text => check(read(text), NAMES).beat;
  near(beat('wave(time)'), 1);
  near(beat('sin(time * 6.2831853)'), 1, 1e-3);
  near(beat('wave(age * 40)'), 0);
  assert.ok(beat('wave(time * 4)') > 3);
  assert.ok(beat('wave(wave(time * 0.5) * 9)') > 3, 'a wave of a wave');
  assert.ok(beat('fract(time * time)') > 3, 'faster and faster');
  assert.ok(beat('time % 0.1 > 0.05 ? 1 : 0') > 3, 'a remainder');
  assert.ok(beat('noise(time * 5, 0)') > 3);
  near(beat('wave(time * 2) * wave(time * 2 + 0.25)'), 4);
  near(beat('hump(wave(time * 2), 0.5, 0.1)'), 4);
  near(beat('ramp(wave(time), #000000, #ffffff, #000000, #ffffff)'), 3);
  near(beat('ember * (0.8 + 0.2 * wave(time * 0.1 + one))'), 0.1);
  near(beat('time > 5 ? 1 : 0'), 0);
});

const made = over => ({ graph: 'murmuration', title: 'Embers', colours: { ash: '#3b3f46', ember: '#ff7a2f' }, names: { heat: '(1 - age)^2' }, bird: { colour: 'mix(ash, ember, heat)', light: 'heat' }, ...over });
const no = (over, words) => assert.throws(() => compose(made(over)), e => e instanceof FormulaError && words.test(e.message));
test('a composition is read into its parts, and what a channel comes to can be asked', () => {
  const c = compose(made());
  assert.deepEqual(Object.keys(c.parts), ['bird']);
  near(c.parts.bird.value('light', { age: 0.5 }), 0.25);
  const [r, g, b] = c.parts.bird.value('colour', { age: 0 });
  assert.ok(r > 0.95 && g < 0.25 && b < 0.05, 'the ember is itself');
});
test('a composition is refused with the place that is wrong', () => {
  no({ graph: 'nowhere' }, /^graph: one of/);
  no({ bird: { glow: '1' } }, /^bird\.glow: there is no such thing here/);
  no({ whale: { colour: 'ash' } }, /^whale: murmuration has no such part/);
  no({ bird: { colour: '1' } }, /^bird\.colour: it gives a number, and should give a colour/);
  no({ colours: { ash: 'grey' } }, /^colours\.ash: write it as #rrggbb/);
  no({ colours: { 'a b': '#112233' } }, /is not a name/);
  no({ names: { age: '1' } }, /^names\.age: that name has a meaning already/);
  no({ names: { heat: '1 +' } }, /^names\.heat: It ends too early/);
  no({ bird: { light: 'wave(time * 9)' } }, /beats 9\.0 times a second; at most 3/);
  no({ names: { heat: 'wave(time * 9)' } }, /^bird\.colour: it beats 9\.0 times a second/);
  no({ bird: { light: '1; discard' } }, /is not expected here|character/);
});
test('nothing an agent wrote reaches the shader as it was written', () => {
  const source = '#version 300 es\nMADE_TOOLS\nvoid main(){\nMADE_BIRD\n}';
  const c = compose(made({ title: '*/ void hidden(){}', reason: '$& $1 #define X', names: { heat: '(1 - age)^2', unused_secret: 'age' } }));
  const out = into(source, c);
  for (const word of ['hidden', 'unused_secret', '$&', '#ff7a2f', 'ember', 'define X']) assert.ok(!out.includes(word), word);
  assert.ok(out.includes('n_heat') && out.includes('#define HAS_BIRD') && !out.includes('MADE_BIRD'));
});
test('an agent is told every function, every part and everything a part knows', () => {
  const graph = { nodes: [{ label: 'A book', type: 'work', cluster: 0, year: 1851, provenance: 'book' }, { label: 'A note', type: 'note', cluster: 1, year: 2026, provenance: 'human' }], edges: [{ source: 0, target: 1 }], clusters: [{ label: 'A book' }, { label: 'Notes' }] };
  for (const name of Object.keys(PARTS)) {
    const text = ask(name, graph);
    for (const f of Object.keys(FUNCTIONS)) if (/^[a-z]/.test(f) && f !== 'if' && f !== 'pow') assert.match(text, new RegExp(`\\b${f}\\b`), `${name}: ${f}`);
    for (const [part, p] of Object.entries(PARTS[name])) for (const k of [...Object.keys(p.gives), ...Object.keys(p.knows)]) assert.match(vocabulary(name), new RegExp(`\\b${k}\\b`), `${name}.${part}.${k}`);
    assert.match(text, /A book \(a book\): 1 thing, age 1/);
    assert.match(text, /Notes \(the person’s own\)/);
    assert.match(again(name, graph, { title: 'X' }, { round: 1, rounds: 2, refused: 'bird.light: no' }), /could not draw it: bird\.light: no/);
  }
});
test('what is true of a thing is true', () => {
  const nodes = [
    { type: 'work', cluster: 0, year: -370, provenance: 'book' },
    { type: 'passage', cluster: 0, year: -370, provenance: 'book' },
    { type: 'work', cluster: 1, year: 1851, provenance: 'book' },
    { type: 'note', cluster: 2, year: 2026, provenance: 'human' },
    { type: 'note', cluster: 3, year: 2026, provenance: 'codex' },
  ];
  const f = facts({ nodes, edges: [{ source: 1, target: 2 }, { source: 1, target: 3 }] });
  assert.deepEqual([0, 2, 3].map(i => f.of(i).age), [1, 0.5, 0]);
  assert.deepEqual([0, 1, 3].map(i => f.of(i).whole), [1, 0, 0]);
  assert.equal(f.of(1).ties, 1);
  assert.equal(f.of(4).ties, 0.125);
  assert.deepEqual([0, 3, 4].map(i => [f.of(i).book, f.of(i).yours, f.of(i).agent]), [[1, 0, 0], [0, 1, 0], [0, 0, 1]]);
  assert.deepEqual([f.of(0).crowd, f.of(2).crowd], [1, 0]);
  assert.equal(f.groups.of(0).age, 1);
  assert.equal(f.groups.of(2).yours, 1);
});
test('names are light on a dark ground and dark on a light one', () => {
  assert.equal(lettering([[0.01, 0.01, 0.03]]).dark, true);
  assert.equal(lettering([[0.8, 0.75, 0.6]]).dark, false);
});
process.exit(failed ? 1 : 0);
