#!/usr/bin/env node
// Compositions an agent makes of a graph (ui/graphs/composed.js): what is read, what is refused and how it is said, that
// nothing an agent wrote reaches the shader as it was written, and what an agent is told (ui/graphs/telling.js).
import assert from 'node:assert/strict';
import { FUNCTIONS, FormulaError } from '../ui/graphs/formula.js';
import { compose, into, facts, lettering, numbered, PARTS } from '../ui/graphs/composed.js';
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
const near = (a, b, by = 1e-6) => assert.ok(Math.abs(a - b) < by, `${a} is not ${b}`);

const made = over => ({
  graph: 'murmuration',
  title: 'Embers',
  colours: { ash: '#3b3f46', ember: '#ff7a2f' },
  names: { heat: '(1 - age)^2' },
  bird: { colour: 'mix(ash, ember, heat)', light: 'heat' },
  ...over,
});
const no = (over, words) =>
  assert.throws(
    () => compose(made(over)),
    e => e instanceof FormulaError && words.test(e.message),
  );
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
  no({ names: { age: '1' } }, /^age: that name has a meaning already: how old/);
  no({ colours: { time: '#112233' } }, /^time: that name has a meaning already/);
  no({ names: { ember: '1' } }, /^names\.ember: a colour has that name/);
  no({ names: { heat: '1 +' } }, /^names\.heat: It ends too early/);
  no({ bird: { light: 'wave(time * 9)' } }, /beats 9\.0 times a second; at most 3/);
  no({ names: { heat: 'wave(time * 9)' } }, /^bird\.colour: it beats 9\.0 times a second/);
  no({ bird: { light: '1; discard' } }, /is not expected here|character/);
});
test('names may stand in any order, and be about another part only', () => {
  const c = compose(
    made({
      names: { warm: 'heat * 2', heat: '(1 - age)^2', far: 'high * 0.5' },
      bird: { light: 'warm' },
      sky: { colour: 'mix(ash, ember, far)' },
    }),
  );
  near(c.parts.bird.value('light', { age: 0.5 }), 0.5);
  no({ names: { a: 'b + 1', b: 'a + 1' }, bird: { light: 'a' } }, /^bird\.light: in “.”: it leans on itself/);
  no({ names: { far: 'high * 0.5' }, bird: { light: 'far' } }, /^bird\.light: in “far”: There is no “high” here/);
});
test('a part may cost only so much to draw', () => {
  no(
    { bird: { light: Array.from({ length: 24 }, (_, i) => `clouds(x * ${i}, y, time * 0.01)`).join(' + ') } },
    /^bird: it is too much to draw/,
  );
});
test('whatever is sent, it is read or refused in words', () => {
  const junk = [
    null,
    undefined,
    1,
    '',
    'x',
    [],
    {},
    { graph: 'constructor' },
    { graph: '__proto__' },
    { graph: 'planet' },
    { graph: 'planet', land: null },
    { graph: 'planet', land: 'red' },
    { graph: 'planet', land: [] },
    { graph: 'planet', constructor: {} },
    { graph: 'planet', land: { colour: null } },
    { graph: 'planet', land: { colour: { a: 1 } } },
    { graph: 'planet', land: { constructor: '1' } },
    { graph: 'planet', colours: [1], land: {} },
    { graph: 'planet', colours: { a: 1 }, land: {} },
    { graph: 'planet', names: { a: null }, land: {} },
    JSON.parse('{"graph":"planet","names":{"__proto__":"1"},"land":{"light":"__proto__"}}'),
    { graph: 'planet', land: { colour: '#fff' } },
    { graph: 'planet', land: { light: 'toString' } },
  ];
  for (const j of junk)
    assert.throws(
      () => compose(j),
      e => e instanceof FormulaError && e.message.length > 8,
      JSON.stringify(j),
    );
  const words = [
    'age',
    'ties',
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
    'heat',
    '%',
    '/',
  ];
  let n = 1;
  const pick = () => words[(n = (n * 48271) % 2147483647) % words.length];
  for (let i = 0; i < 4000; i++) {
    const text = Array.from({ length: 1 + (i % 9) }, pick).join(' ');
    try {
      const c = compose({ graph: 'planet', land: { light: text } });
      assert.ok(Number.isFinite(c.parts.land.value('light', { age: 0.3, ties: 0.7, time: 12 })), text);
    } catch (e) {
      assert.ok(e instanceof FormulaError, `${text}: ${e.stack}`);
    }
  }
});
test('nothing an agent wrote reaches the shader as it was written', () => {
  const source = '#version 300 es\nMADE_TOOLS\nvoid main(){\nMADE_BIRD\n}';
  const c = compose(made({ title: '*/ void hidden(){}', reason: '$& $1 #define X', names: { heat: '(1 - age)^2', unused_secret: 'age' } }));
  const out = into(source, c);
  for (const word of ['hidden', 'unused_secret', '$&', '#ff7a2f', 'ember', 'define X']) assert.ok(!out.includes(word), word);
  assert.ok(out.includes('n_heat') && out.includes('#define HAS_BIRD') && !out.includes('MADE_BIRD'));
});
test('an agent is told every function, every part and everything a part knows', () => {
  const graph = {
    nodes: [
      { label: 'A book', type: 'work', cluster: 0, year: 1851, provenance: 'book' },
      { label: 'A note', type: 'note', cluster: 1, year: 2026, provenance: 'human' },
    ],
    edges: [{ source: 0, target: 1 }],
    clusters: [{ label: 'A book' }, { label: 'Notes' }],
  };
  for (const name of Object.keys(PARTS)) {
    const text = ask(name, graph);
    for (const f of Object.keys(FUNCTIONS))
      if (/^[a-z]/.test(f) && f !== 'if' && f !== 'pow') assert.match(text, new RegExp(`\\b${f}\\b`), `${name}: ${f}`);
    for (const [part, p] of Object.entries(PARTS[name]))
      for (const k of [...Object.keys(p.gives), ...Object.keys(p.knows)])
        assert.match(vocabulary(name), new RegExp(`\\b${k}\\b`), `${name}.${part}.${k}`);
    assert.match(text, /A book \(a book\): 1 thing, age 1/);
    assert.match(text, /Notes \(the person’s own\)/);
    assert.match(
      again(name, graph, { title: 'X' }, { round: 1, rounds: 2, refused: 'bird.light: no' }),
      /could not draw it: bird\.light: no/,
    );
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
  const f = facts({
    nodes,
    edges: [
      { source: 1, target: 2 },
      { source: 1, target: 3 },
    ],
  });
  assert.deepEqual(
    [0, 2, 3].map(i => f.of(i).age),
    [1, 0.5, 0],
  );
  assert.deepEqual(
    [0, 1, 3].map(i => f.of(i).whole),
    [1, 0, 0],
  );
  assert.equal(f.of(1).ties, 1);
  assert.equal(f.of(4).ties, 0.125);
  assert.deepEqual(
    [0, 3, 4].map(i => [f.of(i).book, f.of(i).yours, f.of(i).agent]),
    [
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    ],
  );
  assert.deepEqual([f.of(0).crowd, f.of(2).crowd], [1, 0]);
  assert.equal(f.groups.of(0).age, 1);
  assert.equal(f.groups.of(2).yours, 1);
});
test('a group keeps the number it was given, whatever comes and goes', () => {
  const group = id => ({ id: `c-${id}` }),
    then = { clusters: ['dante', 'melville', 'plato'].map(group), nodes: [0, 1, 2].map(cluster => ({ cluster })), edges: [] },
    kept = numbered(then);
  assert.deepEqual(kept, { 'c-dante': 0, 'c-melville': 1, 'c-plato': 2 });
  const now = { clusters: ['austen', 'dante', 'plato', 'woolf'].map(group), nodes: [0, 1, 2, 3].map(cluster => ({ cluster })), edges: [] },
    f = facts(now, [], { kept });
  assert.deepEqual(
    [0, 1, 2, 3].map(i => f.of(i).group),
    [3, 0, 2, 4],
  );
  assert.deepEqual(
    [0, 1, 2, 3].map(g => [f.groups.of(g).group, f.data[1024 * 4 * (f.rows - 1) + g * 8 + 4]]),
    [3, 0, 2, 4].map(n => [n, n]),
  );
  assert.deepEqual(compose(made({ groups: { 'c-plato': 2, 'c-x': 99, 'c-y': 'no' } })).groups, { 'c-plato': 2 });
});
test('how long since you read it is when its book was last opened', () => {
  const nodes = [
    { type: 'work', cluster: 0, ref: 'w-1', provenance: 'book' },
    { type: 'passage', cluster: 0, provenance: 'book' },
    { type: 'work', cluster: 1, ref: 'w-2', provenance: 'book' },
    { type: 'work', cluster: 2, ref: 'w-3', provenance: 'book' },
    { type: 'note', cluster: 3, provenance: 'human' },
  ];
  const now = Date.parse('2026-06-30T12:00:00Z'),
    works = [
      { id: 'w-1', lastOpened: '2026-06-30T11:00:00Z' },
      { id: 'w-2', lastOpened: '2026-06-09' },
      { id: 'w-3', lastOpened: null },
    ];
  const f = facts({ nodes, edges: [] }, works, { now });
  near(f.of(0).read, 0, 0.01);
  near(f.of(1).read, 0, 0.01);
  near(f.of(2).read, 0.52, 0.02);
  assert.deepEqual([f.of(3).read, f.of(4).read], [1, 1]);
});
test('names are light on a dark ground and dark on a light one', () => {
  assert.equal(lettering([[0.01, 0.01, 0.03]]).dark, true);
  assert.equal(lettering([[0.8, 0.75, 0.6]]).dark, false);
});
process.exit(failed ? 1 : 0);
