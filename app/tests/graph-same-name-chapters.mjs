#!/usr/bin/env node
// Verifies that buildRealGraph disambiguates repeated chapter titles within a book (e.g. speaker-named chapters)
// using chapter numbers while leaving unique-title books completely unchanged.
import assert from 'node:assert/strict';
import { buildRealGraph } from '../server/graph-real.mjs';

const speakers = ['Clara', 'Tomas', 'Nora'];
const polyTexts = Array.from({ length: 12 }, (_, i) => ({
  id: `t-alder-${i + 1}`,
  workId: 'w-alder',
  n: i + 1,
  title: speakers[i % 3],
  short: speakers[i % 3],
  blocks: [
    { id: `t-alder-${i + 1}:1`, n: 1, text: `Opening of ${speakers[i % 3]} chapter ${i + 1}.` },
    { id: `t-alder-${i + 1}:2`, n: 2, text: `Second paragraph of ${speakers[i % 3]} chapter ${i + 1}.` },
  ],
  footnotes: [],
}));

const uniqueTexts = [
  { id: 't-plain-1', workId: 'w-plain', n: 1, title: 'Loomings', short: 'Loomings', blocks: [{ id: 't-plain-1:1', n: 1, text: 'Call me Ishmael.' }], footnotes: [] },
  { id: 't-plain-2', workId: 'w-plain', n: 2, title: 'The Carpet-Bag', short: 'The Carpet-Bag', blocks: [{ id: 't-plain-2:1', n: 1, text: 'I stuffed a shirt or two.' }], footnotes: [] },
];

const corpus = {
  works: [
    { id: 'w-alder', title: 'The Crossing at Alder', short: 'The Crossing at Alder', year: 2026, anchorTexts: polyTexts.map((t) => t.id) },
    { id: 'w-plain', title: 'Moby-Dick', short: 'Moby-Dick', year: 1851, anchorTexts: uniqueTexts.map((t) => t.id) },
  ],
  texts: [...polyTexts, ...uniqueTexts],
  annotations: [
    { id: 'a-1', workId: 'w-alder', textId: 't-alder-7', target: 't-alder-7:2', quote: 'Second paragraph of Clara chapter 7.', note: 'Turning point.' },
  ],
  summons: [],
  memories: [],
  manuscripts: [],
  linkedNotes: [],
  edges: [],
};

const graph = buildRealGraph(corpus, { expandChapters: true });
const byId = new Map(graph.nodes.map((n) => [n.id, n]));

// 1. All 4 Clara chapter nodes must have distinct labels including their chapter number.
const claraLabels = ['t-alder-1', 't-alder-4', 't-alder-7', 't-alder-10'].map((id) => byId.get(id)?.label);
assert.deepEqual(claraLabels, [
  'The Crossing at Alder · 1 · Clara',
  'The Crossing at Alder · 4 · Clara',
  'The Crossing at Alder · 7 · Clara',
  'The Crossing at Alder · 10 · Clara',
]);

// 2. Marked passage node under Clara chapter 7 inherits the disambiguated chapter label.
assert.equal(byId.get('t-alder-7:2')?.label, 'The Crossing at Alder · 7 · Clara · ¶2');

// 3. workChapters carries distinct labels for repeated titles.
const alderChapters = graph.workChapters?.['w-alder'] || [];
assert.deepEqual(
  alderChapters.filter((c) => c.id === 't-alder-1' || c.id === 't-alder-7').map((c) => c.label),
  ['1 · Clara', '7 · Clara'],
);

// 4. Unique-title book keeps its exact original labels untouched.
assert.equal(byId.get('t-plain-1')?.label, 'Moby-Dick · Loomings');
assert.equal(byId.get('t-plain-2')?.label, 'Moby-Dick · The Carpet-Bag');
assert.deepEqual(
  (graph.workChapters?.['w-plain'] || []).map((c) => c.label),
  ['Loomings', 'The Carpet-Bag'],
);

console.log('PASS graph-same-name-chapters');
console.log('failed: 0');
