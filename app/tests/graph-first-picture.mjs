#!/usr/bin/env node
// What the first picture of a graph rests on: its programs with the uniforms of an arrangement written in as
// constants, and the layout of Cloisonné, which looks only near each cell and must still find every cell's shape.
import assert from 'node:assert/strict';
import { graphToTyped } from '../server/graph-real.mjs';
import { buildWorld } from '../ui/graphs/cloisonne/js/build.js';
import { withConstants } from '../ui/graphs/programs.js';

let failed = 0;
const check = (name, fn) => {
  try {
    fn();
    console.log('PASS ' + name);
  } catch (e) {
    failed++;
    console.log(`FAIL ${name} — ${String(e.message).split('\n')[0]}`);
  }
};

check('a uniform becomes a constant, its neighbours stay uniforms', () => {
  const source = 'uniform vec4 uA, uB , uC;\nuniform highp float uD;\nvoid main() { uA + uB; }';
  assert.equal(
    withConstants(source, { uB: 'vec4(0.0)', uD: '1.0' }),
    'uniform vec4 uA, uC; const vec4 uB = vec4(0.0);\nconst float uD = 1.0;\nvoid main() { uA + uB; }',
  );
  assert.throws(() => withConstants(source, { uE: '0.0' }), /There is no uniform uE/);
});

// An archive with one very large book, several middling ones and one of a single chapter.
const SIZES = [700, 160, 90, 60, 40, 12, 3, 1];
const graph = () => {
  const nodes = [],
    edges = [],
    clusters = [];
  let r = 7;
  const random = () => (r = (r * 16807) % 2147483647) / 2147483647;
  const tie = (source, target, kind) => {
    edges.push({ source, target, kind, weight: 0.5, provenance: 'book', confidence: 1 });
    nodes[source].degree++;
    nodes[target].degree++;
  };
  SIZES.forEach((size, cluster) => {
    const book = nodes.length;
    clusters.push({ id: cluster, name: 'Book ' + cluster, motif: null, x: random() * 2 - 1, y: random() * 2 - 1 });
    for (let i = 0; i <= size; i++) {
      const id = `${cluster}-${i}`;
      nodes.push({
        id,
        index: nodes.length,
        label: id,
        ref: id,
        type: i ? 'passage' : 'work',
        cluster,
        weight: i ? 0.2 : 1,
        degree: 0,
        year: 1850,
        provenance: 'book',
      });
      if (i) tie(book, nodes.length - 1, 'contains');
    }
  });
  for (let i = 0; i < 400; i++) tie(Math.floor(random() * nodes.length), Math.floor(random() * nodes.length), 'echoes');
  return { nodes, edges, clusters };
};
const build = () => {
  const g = graph();
  return buildWorld({ makeGraph: () => g, graphToTyped, dateOf: () => '1850-06-01' }, { seed: 1 });
};
const W = build();

check('Cloisonné: the panes fill the window, and none is missing', () => {
  const sum = W.cellArea.reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(sum / W.windowArea - 1) < 1e-6, `they fill ${sum / W.windowArea} of it`);
  const empty = W.polys.slice(0, W.N).filter(p => p.length < 9).length;
  assert.equal(empty, 0, `${empty} have no pane`);
});

check('Cloisonné: every point of the window is in the pane of the site that claims it', () => {
  const [x0, y0, x1, y1] = W.bounds;
  let r = 11;
  const random = () => (r = (r * 16807) % 2147483647) / 2147483647;
  for (let k = 0; k < 6000; k++) {
    const x = x0 + (x1 - x0) * random(),
      y = y0 + (y1 - y0) * random();
    let site = -1,
      least = Infinity;
    for (let s = 0; s < W.S; s++) {
      const d = (x - W.SX[s]) ** 2 + (y - W.SY[s]) ** 2 - W.SW[s];
      if (d < least) [least, site] = [d, s];
    }
    const p = W.polys[site],
      n = p.length / 3;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n,
        side = (p[j * 3] - p[i * 3]) * (y - p[i * 3 + 1]) - (p[j * 3 + 1] - p[i * 3 + 1]) * (x - p[i * 3]);
      assert.ok(side > -1e-3, `site ${site} claims ${x}, ${y}, but its pane does not reach it`);
    }
  }
});

check('Cloisonné: the same archive gives the same window', () => {
  const again = build();
  assert.deepEqual([...again.SX], [...W.SX]);
  assert.deepEqual([...again.cellArea], [...W.cellArea]);
});

console.log('failed: ' + failed);
process.exit(failed ? 1 : 0);
