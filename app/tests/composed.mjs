#!/usr/bin/env node
// Compositions an agent makes of a graph (ui/graphs/composed.js): what is read, what is refused and how it is said, and that
// nothing an agent wrote reaches the shader as it was written.
import assert from 'node:assert/strict';
import { FormulaError } from '../ui/graphs/formula.js';
import {
  compose,
  composeFor,
  into,
  facts,
  hidden,
  hexOf,
  lettering,
  numbered,
  spots,
  tiesOf,
  wornAs,
  PARTS,
} from '../ui/graphs/composed.js';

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
  no({ bird: { light: 'wave(time * 9)' } }, /could flash 9\.0 times a second, and at most 3 is allowed/);
  no({ names: { heat: 'wave(time * 9)' } }, /^bird\.colour: it could flash \d/);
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
  no({ bird: { light: Array.from({ length: 24 }, (_, i) => `clouds(x * ${i}, y, 0.01)`).join(' + ') } }, /^bird: it is too much to draw/);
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
  assert.ok(out.includes('float n_0 = ') && out.includes('#define HAS_BIRD') && !out.includes('MADE_BIRD'));
});
test('a long reason ends with a whole sentence, a whole word or at least a whole letter', () => {
  const kept = reason => compose(made({ reason })).reason;
  assert.equal(kept('The sea is dark. ' + 'It goes on and on '.repeat(30)), 'The sea is dark.');
  assert.match(kept('It goes on and on '.repeat(30)), /^It goes .{250,}(It|goes|on|and)$/);
  assert.equal(kept('海が暗い。' + 'と'.repeat(400)), '海が暗い。');
  assert.equal(kept('と'.repeat(400)).length, 300);
  const drawn = kept('a' + '🌊'.repeat(300));
  assert.ok(drawn.length <= 300 && !/[\ud800-\udbff](?![\udc00-\udfff])/.test(drawn), 'it ends with half a letter');
});
test('no name an agent chose becomes a word of the shader', () => {
  const source = '#version 300 es\nMADE_TOOLS\nvoid main(){\nMADE_BIRD\n}';
  const c = compose(
    made({
      colours: { my__ink: '#ff7a2f', gl_Position: '#112233' },
      names: { _heat: '1 - age', a__b: '_heat * 0.5', main: 'a__b + 0.1' },
      bird: { colour: 'mix(my__ink, gl_Position, main)', light: '_heat' },
    }),
  );
  const mine = into(source, c).replace(/MADE_TOOLS[\s\S]*?void main/, '');
  for (const word of ['__', '_heat', 'my_', 'gl_Position', 'USES_MAIN', 'USES_A_']) assert.ok(!mine.includes(word), word);
  assert.ok(mine.includes('#define USES_AGE'));
  near(c.parts.bird.value('light', { age: 0.25 }), 0.75);
});
test('a graph wears what it was given, and its own colours where nothing was said', () => {
  const plain = { sky: { colour: '#20242e' }, bird: { colour: '#d8d2c4' } },
    on = m => composeFor('murmuration', m, plain);
  for (const sky of [undefined, {}]) {
    const c = on(made({ sky }));
    assert.deepEqual(Object.keys(c.parts).sort(), ['bird', 'sky']);
    near(c.parts.sky.value('colour', {})[0], ((0x20 / 255 + 0.055) / 1.055) ** 2.4, 1e-3);
    near(c.parts.bird.value('light', { age: 0.5 }), 0.25);
    assert.equal(c.title, 'Embers');
  }
  assert.throws(() => on({ graph: 'murmuration', sky: {} }), /says nothing about/);
  assert.throws(
    () => on({ graph: 'planet', land: { light: '1' } }),
    /graph: this is the murmuration, and the composition is for the planet/,
  );
  assert.throws(() => on(null), FormulaError);
});
test('what is found about a formula is true wherever it is drawn', () => {
  no({ bird: { light: 'wave(time * x)' } }, /flash 4\.0 times a second/); // at the side of a picture four times as wide as high
  compose(made({ bird: { light: 'wave(time * x / 2)' } }));
  assert.match(compose(made({ bird: { light: 'x' } })).parts.bird.code, /clamp\(here\.x, -4\.0, 4\.0\)/);
});
test('ties are drawn by how many they are and whose', () => {
  const c = compose(made({ ties: { colour: 'agent ? #000000 : mix(ash, #ffffff, strength)', seen: 'agent ? 0.2 : strength' } })),
    all = tiesOf(c, [1, 0, 0], 1),
    at = i => [...all.subarray(i * 4, i * 4 + 4)].map(v => +v.toFixed(2));
  assert.equal(all.length, 22 * 4);
  assert.deepEqual(
    [at(10), at(11), at(21)],
    [
      [1, 1, 1, 1],
      [0, 0, 0, 0.2],
      [0, 0, 0, 0.2],
    ],
  );
  near(at(3)[3], 0.3);
  assert.deepEqual([...tiesOf(compose(made()), [1, 0, 0], 0.5).subarray(40, 44)], [1, 0, 0, 0.5]);
});
test('a thing can be faint, and is never gone', () => {
  const sky = { graph: 'celestial', title: 'Nothing', reason: 'None.', sky: { colour: '#101418' }, star: { colour: '#ffffff', seen: '0' } };
  assert.equal(compose(sky).parts.star.value('seen', {}), 0.25);
  assert.match(compose(sky).parts.star.code, /0\.25/);
});
test('of a part that knows nothing it is said that it knows nothing', () => {
  const sky = {
    graph: 'celestial',
    title: 'Hours',
    reason: 'None.',
    sky: { colour: '#101418' },
    chart: { colour: 'mix(#000000, #ffffff, time)' },
  };
  assert.throws(() => compose(sky), /There is no “time” here\. It is one for the whole graph/);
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
  // whose a group is: whose most of its things are, never something between two of them
  const whose = hands => facts({ nodes: hands.map(provenance => ({ type: 'note', cluster: 0, provenance })), edges: [] }).groups.of(0),
    is = ({ book, yours, agent }) => [book, yours, agent];
  assert.deepEqual(is(whose(['book', 'book', 'book', 'codex', 'codex'])), [1, 0, 0]);
  assert.deepEqual(is(whose(['book', 'antigravity', 'claude', 'codex'])), [0, 0, 1]);
  assert.deepEqual(is(whose(['human', 'human', 'antigravity'])), [0, 1, 0]);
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
test('a picture may make a thing faint and may not hide it', () => {
  const nodes = Array.from({ length: 60 }, (_, i) => ({
      type: i % 6 ? 'passage' : 'work',
      cluster: i % 5,
      year: 1800 + i,
      provenance: i % 5 === 4 ? 'codex' : 'book',
    })),
    truths = facts({ nodes, edges: nodes.slice(1).map((_, i) => ({ source: i, target: i + 1 })) }),
    of = c => hidden({ title: 'x', ...c }, truths, nodes);
  // the least there is of a thing, whatever was asked for
  const least = (graph, part, channel) => compose({ graph, [part]: { [channel]: '0' } }).parts[part].value(channel, { strength: 1 });
  assert.ok(least('celestial', 'star', 'seen') >= 0.2 && least('planet', 'thing', 'rise') >= 0.2);
  for (const graph of Object.keys(PARTS)) assert.ok(least(graph, 'ties', 'seen') >= 0.1, graph);
  // the colour of what lies around it
  assert.match(of({ graph: 'celestial', sky: { colour: '#101828' }, star: { colour: '#121a2a' } }), /^star\.colour: 60 of 60 things/);
  assert.match(
    of({ graph: 'murmuration', sky: { colour: '#e8e2d2' }, bird: { colour: 'agent ? #e8e2d2 : #202020' } }),
    /^bird\.colour: 12 of 12 things an agent supposed/,
  );
  assert.match(of({ graph: 'pixelfield', plate: { colour: '#40566b' }, thing: { colour: '#40566b' } }), /^thing\.colour/);
  assert.match(of({ graph: 'planet', land: { colour: '#31495a' }, sea: { colour: '#31495a' } }), /^land\.colour: 5 of 5 groups/);
  assert.match(of({ graph: 'cloisonne', pane: { colour: '#e01404' }, behind: { colour: '#000000' } }), /^pane\.colour/);
  assert.match(
    of({ graph: 'celestial', sky: { colour: '#101828' }, ties: { colour: 'agent ? #101828 : #ffffff' } }),
    /^ties\.colour: those an agent/,
  );
  // quiet is allowed, and so is a lamp in its own colour, and a graph that says nothing of its things
  assert.equal(of({ graph: 'celestial', sky: { colour: '#101828' }, star: { colour: '#3a4860', seen: '0' } }), null);
  assert.equal(of({ graph: 'murmuration', sky: { colour: '#101828' }, bird: { colour: '#101828', light: '1' } }), null);
  for (const [graph, part] of [
    ['celestial', 'sky'],
    ['murmuration', 'sky'],
    ['pixelfield', 'plate'],
    ['planet', 'sea'],
    ['cloisonne', 'lead'],
  ])
    assert.equal(of({ graph, [part]: { colour: '#1a2130' } }), null, graph);
  assert.equal(of({ graph: 'celestial', sky: { colour: '#e8e2d2' } }), null); // its stars are dark there
  assert.equal(of({ graph: 'murmuration', sky: { colour: '#e8e2d2' } }), null); // and so are its birds
  // a lamp is as good as hidden where all is white, and in the light of a sea that shines
  for (const made of [
    { graph: 'celestial', sky: { colour: '#ffffff' }, star: { colour: '#ffffff', light: '2' } },
    { graph: 'murmuration', sky: { colour: '#ffffff' }, bird: { colour: '#ffffff', light: '2' } },
    { graph: 'pixelfield', plate: { colour: '#ffffff' }, thing: { colour: '#ffffff', light: '2' } },
    { graph: 'planet', sea: { colour: '#ffffff', light: '2' }, land: { colour: '#ffffff', light: '2' } },
  ])
    assert.match(of(made), /colour: \d+ of \d+/, made.graph);
  // where the ground is pale in one part and dark in another, a thing has to be found in both
  const dawn = { graph: 'celestial', sky: { colour: 'ramp(y * 0.5 + 0.5, #e9e2cc, #e9e2cc, #101830, #101830, #101830)' } };
  assert.match(of(dawn), /^star\.colour: 60 of 60 things .* in \d+ of the 24 places that were looked at, one of them where y = -0\.\d+\./);
  assert.match(of({ ...dawn, star: { colour: '#e8e2d2' } }), /^star\.colour: 60 of 60/);
  assert.equal(of({ ...dawn, star: { colour: '#c04a1a' } }), null);
  assert.equal(of({ ...dawn, star: { colour: 'y < -0.1 ? #101830 : #e9e2cc' } }), null);
  assert.equal(of({ ...dawn, sky: { colour: 'y < -0.6 ? #e9e2cc : #101830' } }), null); // a pale rim takes nothing away
  // things it gives no colour are drawn in the one that was asked about: light or dark, as is seen where things lie
  const ink = made =>
    hexOf(
      wornAs(made.graph, { title: 'x', ...made }).parts[{ celestial: 'star', murmuration: 'bird', pixelfield: 'thing' }[made.graph]].value(
        'colour',
        {},
      ),
    );
  for (const [graph, part, by] of [
    ['pixelfield', 'plate', 'land > 0.2'],
    ['pixelfield', 'plate', 'printed'],
    ['celestial', 'sky', 'starry > 0.1'],
    ['murmuration', 'sky', 'near > 0.25'],
  ])
    for (const [there, elsewhere, seen] of [
      ['#e9e2cc', '#101830', /^#2/],
      ['#101830', '#e9e2cc', /^#[de]/],
    ]) {
      const made = { graph, [part]: { colour: `${by} ? ${there} : ${elsewhere}` } };
      assert.equal(of(made), null, made[part].colour);
      assert.match(ink(made), seen, made[part].colour);
    }
  assert.match(
    of({ graph: 'celestial', sky: { colour: 'starry > 0.3 ? #e9e2cc : #101830' } }),
    /^star\.colour: .* where starry = 0\.\d+\./,
  ); // some lie in each
  // the globe is turned: what lies behind it counts
  assert.match(
    of({ graph: 'planet', land: { colour: 'gz < 0 ? #2a3342 : #d9d2c0' } }),
    /^land\.colour: 5 of 5 groups .* where gz = -0\.\d+\./,
  );
  // and before there is a book, one is asked about that may come
  const none = c => hidden({ title: 'x', ...c }, facts({ nodes: [], edges: [] }), []);
  assert.match(none({ graph: 'celestial', sky: { colour: '#101828' }, star: { colour: '#101828' } }), /^star\.colour/);
  assert.match(none({ graph: 'planet', sea: { colour: '#31495a' }, land: { colour: '#31495a' } }), /^land\.colour/);
  assert.match(none({ graph: 'celestial', sky: { colour: '#101828' }, ties: { colour: '#101828' } }), /^ties\.colour/);
  for (const [graph, part] of [
    ['celestial', 'sky'],
    ['cloisonne', 'lead'],
    ['planet', 'sea'],
  ])
    assert.equal(none({ graph, [part]: { colour: '#1a2130' } }), null, graph);
  // what moves is looked at more than once: it may dip into the ground, and may not stay there
  const pulse = ink => of({ graph: 'celestial', sky: { colour: '#101828' }, star: { colour: `mix(#101828, #e8e2d2, ${ink})` } });
  assert.equal(pulse('smoothstep(0, 2, abs(time - 59))'), null);
  assert.match(pulse('1 - smoothstep(1, 3, abs(time - 20))'), /^star/); // there at the second it stands still at, and never again
  assert.match(pulse('smoothstep(1, 3, abs(time - 20))'), /^star/); // and gone for whoever asked for no movement
});
test('the few things you wrote are asked about by themselves', () => {
  const nodes = Array.from({ length: 200 }, (_, i) => ({
      type: 'passage',
      cluster: i % 5,
      year: 1800 + i,
      provenance: i % 50 ? 'book' : 'human',
    })),
    truths = facts({ nodes, edges: [] }),
    said = hidden(
      { title: 'x', graph: 'celestial', sky: { colour: '#101828' }, star: { colour: 'yours ? #101828 : #e8e2d2' } },
      truths,
      nodes,
    );
  assert.match(said, /^star\.colour: 4 of 4 things the person wrote have/);
});
test('any one thing may be said about a part, and the rest of it is as it was', () => {
  const nodes = Array.from({ length: 30 }, (_, i) => ({ type: 'passage', cluster: i % 3, provenance: ['book', 'human', 'claude'][i % 3] })),
    truths = facts({ nodes, edges: [] });
  let asked = 0;
  for (const [graph, parts] of Object.entries(PARTS))
    for (const [part, { gives }] of Object.entries(parts))
      for (const [channel, [kind]] of Object.entries(gives)) {
        const made = { graph, title: 'x', [part]: { [channel]: kind === 'colour' ? '#c04020' : '0.5' } },
          where = `${graph} ${part}.${channel}`;
        assert.doesNotThrow(() => hidden(made, truths, nodes), where);
        const worn = composeFor(graph, made);
        assert.ok(worn.parts[part].gives.includes(channel), where);
        // what the graph draws all of its things by, and the ground they lie on, always has a colour
        for (const main of Object.keys(composeFor(graph, { graph, ties: { seen: '1' } }).parts))
          if (parts[main].gives.colour)
            assert.ok(main === 'ties' || worn.parts[main].gives.includes('colour'), `${where}: ${main} has no colour`);
        asked++;
      }
  assert.ok(asked > 30);
  // its own names and colours are not those of what was left out
  const bird = composeFor('murmuration', {
    graph: 'murmuration',
    colours: { ink: '#ff0000' },
    names: { half: 'age * 0.5' },
    bird: { size: '1 + half' },
  }).parts.bird;
  near(bird.value('size', { age: 1 }), 1.5, 1e-6);
  assert.ok(bird.value('colour', {}).every(v => v > 0.4));
  assert.ok(bird.code.includes('madeColour = ') && bird.code.includes('madeSize = ') && bird.uses.has('age'));
});
test('names are light on a dark ground and dark on a light one', () => {
  assert.equal(lettering([[0.01, 0.01, 0.03]]).dark, true);
  assert.equal(lettering([[0.8, 0.75, 0.6]]).dark, false);
});
test('names get a firm halo where the ground alone would not let them be read, and only there', () => {
  const light = v => {
      const s = parseInt(v, 16) / 255;
      return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    },
    bright = h => 0.2126 * light(h.slice(1, 3)) + 0.7152 * light(h.slice(3, 5)) + 0.0722 * light(h.slice(5, 7)),
    against = (a, b) => (Math.max(bright(a), bright(b)) + 0.05) / (Math.min(bright(a), bright(b)) + 0.05);
  const over = colour => {
    const made = compose({ graph: 'murmuration', sky: { colour } });
    return lettering(spots(60).map(([x, y]) => made.parts.sky.value('colour', { x, y, time: 20 })));
  };
  assert.equal(over('mix(#101828, #26344c, y * 0.5 + 0.5)').firm, false);
  for (const colour of [
    'mix(#000000, #ffffff, step(0.5, fract(x * 14)))',
    'mix(#000000, #ffffff, step(0.5, fract(y * 2)))',
    '#777777',
    'mix(#1a1030, #ffd9a0, y * 0.5 + 0.5)',
  ]) {
    const l = over(colour);
    assert.equal(l.firm, true, colour);
    assert.ok(against(l.ink, l.halo) > 7, `${colour}: ${against(l.ink, l.halo)}`);
  }
});
console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
