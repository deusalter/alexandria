#!/usr/bin/env node
// Tests for vocab/atlas.json and vocab/validate.mjs (all 10 Atlas verbs, target shapes,
// named pigments only, limits, hard bans, state.lands matching, graph.direct wrapping,
// and stand-in agent POST /api/arrange round-trip).
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ensureArchiveLayout, closeArchiveIndex } from '../server/archive.mjs';
import { startServer } from '../server/index.mjs';
import { setAgentRunner, resetAgentRunner } from '../server/arrange.mjs';
import { GRAPH_IDS, loadVocab, validateDirectives } from '../server/vocab/validate.mjs';
import { getCachedGraph } from '../server/graph-cache.mjs';
import { setExclusion } from '../server/memory/index.mjs';
import { stateForAgents } from '../server/graph-private.mjs';
import { createArranged, pigmentRgb } from '../ui/graphs/atlas/js/arranged.js';

let failed = 0;
async function check(name, fn) {
  try {
    await fn();
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed += 1;
    const msg = err && err.message ? err.message.replace(/\s+/g, ' ').trim() : String(err);
    console.log(`FAIL: ${name} — ${msg}`);
  }
}

const EXPECTED_VERBS = ['gather', 'colour', 'light', 'point', 'shut', 'open', 'go', 'only', 'ring', 'untouched'];
const PIGMENTS = ['agent', 'ochre', 'verdigris', 'cobalt', 'carmine', 'slate', 'plum', 'olive', 'none'];

// 1. Vocabulary declares exactly the 10 verbs and registers in GRAPH_IDS.
await check('atlas vocab loads cleanly with exact 10 verbs and is registered in GRAPH_IDS', async () => {
  assert.ok(GRAPH_IDS.includes('atlas'), 'GRAPH_IDS must include atlas');
  const vocab = loadVocab('atlas');
  assert.ok(vocab && vocab.id === 'atlas' && vocab.kind === 'graph');
  assert.deepEqual(Object.keys(vocab.verbs).sort(), [...EXPECTED_VERBS].sort());
});

// 2. All 10 verbs validate cleanly with every supported target shape and parameter.
await check('all 10 Atlas verbs validate across single/multi land and node targets', async () => {
  const directives = [
    { verb: 'gather', target: { nodes: ['note:Quarry/ridge.md', 'note:Harbor/jetty.md'] }, params: { name: 'Stone and tide', over: 0.8 }, why: 'Group two notes.' },
    { verb: 'colour', target: { land: 'Quarry' }, params: { colour: 'ochre' }, why: 'Tint Quarry land.' },
    { verb: 'colour', target: { nodes: ['note:Harbor/jetty.md'] }, params: { colour: 'none' }, why: 'Clear tint.' },
    { verb: 'light', target: { land: 'Quarry' }, params: { neighbours: true, over: 0.5 } },
    { verb: 'light', target: { lands: ['Quarry', 'Harbor'] }, params: { neighbours: false } },
    { verb: 'light', target: { node: 'note:Quarry/ridge.md' }, params: {} },
    { verb: 'light', target: { nodes: ['note:Quarry/ridge.md', 'w-salt'] }, params: { over: 0.4 } },
    { verb: 'point', target: { node: 'note:Quarry/ridge.md' }, params: { text: 'First mention of the sluice', over: 0.3 } },
    { verb: 'point', target: { land: 'Harbor' }, params: { text: 'Coastal notes' } },
    { verb: 'shut', target: { land: 'Quarry/Samples' }, params: { over: 0.4 } },
    { verb: 'shut', target: { lands: ['Quarry', 'Harbor'] }, params: {} },
    { verb: 'open', target: { land: 'Quarry/Samples' }, params: { over: 0.4 } },
    { verb: 'open', target: { lands: ['Quarry', 'Harbor'] }, params: {} },
    { verb: 'go', target: { land: 'Quarry' }, params: { zoom: 2.2, over: 0.7 } },
    { verb: 'go', target: { node: 'note:Quarry/ridge.md' }, params: {} },
    { verb: 'go', target: { nodes: ['note:Quarry/ridge.md', 'note:Harbor/jetty.md'] }, params: {} },
    { verb: 'go', target: null, params: { over: 0.5 } },
    { verb: 'only', target: { land: 'Quarry' }, params: { neighbours: true } },
    { verb: 'only', target: { lands: ['Quarry', 'Books'] }, params: { neighbours: false } },
    { verb: 'only', target: { node: 'note:Quarry/ridge.md' }, params: {} },
    { verb: 'only', target: { nodes: ['note:Quarry/ridge.md', 'w-salt'] }, params: {} },
    { verb: 'ring', target: { land: 'Quarry' }, params: { label: 'Core seam', over: 0.4 } },
    { verb: 'ring', target: { lands: ['Quarry', 'Harbor'] }, params: { label: 'Coastal pair' } },
    { verb: 'ring', target: { node: 'note:Quarry/ridge.md' }, params: {} },
    { verb: 'ring', target: { nodes: ['note:Quarry/ridge.md', 'note:Harbor/jetty.md'] }, params: { label: 'Pair' } },
    { verb: 'untouched', target: null, params: { over: 0.5 }, why: 'Restore untouched map.' },
  ];

  const res = validateDirectives(directives, { scope: 'graph', graph: 'atlas', agent: 'claude' });
  assert.equal(res.ok, true, `unexpected refusals: ${JSON.stringify(res.refused)}`);
  assert.equal(res.valid.length, directives.length);
  assert.ok(res.valid.every((d) => d.agent === 'claude'));

  // All 9 named pigments pass
  for (const colour of PIGMENTS) {
    const r = validateDirectives(
      [{ verb: 'colour', target: { land: 'Books' }, params: { colour } }],
      { scope: 'graph', graph: 'atlas', agent: 'codex' }
    );
    assert.equal(r.ok, true, `named pigment ${colour} must be accepted`);
  }

  // gather accepts up to 400 nodes
  const nodes400 = Array.from({ length: 400 }, (_, i) => `note:Realm/n-${i}.md`);
  const g400 = validateDirectives(
    [{ verb: 'gather', target: { nodes: nodes400 }, params: { name: 'Full seam' } }],
    { scope: 'graph', graph: 'atlas', agent: 'antigravity' }
  );
  assert.equal(g400.ok, true, `gather with 400 nodes must pass: ${JSON.stringify(g400.refused)}`);
});

// 3. Limits, invalid pigments (#rrggbb), over-cap arrays, bad targets, and hard bans are refused.
await check('validator refuses hex colours, >400 gather nodes, >12 lands, bad elements, unknown lands, and hard bans', async () => {
  const nodes401 = Array.from({ length: 401 }, (_, i) => `note:Realm/n-${i}.md`);
  const lands13 = Array.from({ length: 13 }, (_, i) => `Realm-${i}`);

  const badCases = [
    ['hex colour', { verb: 'colour', target: { land: 'Quarry' }, params: { colour: '#4a6b5c' } }],
    ['unknown pigment', { verb: 'colour', target: { land: 'Quarry' }, params: { colour: 'gold' } }],
    ['gather 1 node', { verb: 'gather', target: { nodes: ['note:a.md'] }, params: { name: 'Too small' } }],
    ['gather 401 nodes', { verb: 'gather', target: { nodes: nodes401 }, params: { name: 'Too many' } }],
    ['gather missing name', { verb: 'gather', target: { nodes: ['note:a.md', 'note:b.md'] }, params: {} }],
    ['gather empty string element', { verb: 'gather', target: { nodes: ['note:a.md', ''] }, params: { name: 'Mixed' } }],
    ['shut 13 lands', { verb: 'shut', target: { lands: lands13 }, params: {} }],
    ['open empty lands', { verb: 'open', target: { lands: [] }, params: {} }],
    ['shut node target', { verb: 'shut', target: { node: 'note:a.md' }, params: {} }],
    ['point text > 90 chars', { verb: 'point', target: { node: 'note:a.md' }, params: { text: 'x'.repeat(91) } }],
    ['point missing text', { verb: 'point', target: { node: 'note:a.md' }, params: {} }],
    ['go zoom out of range', { verb: 'go', target: { land: 'Quarry' }, params: { zoom: 25 } }],
    ['over out of range', { verb: 'light', target: { land: 'Quarry' }, params: { over: 12 } }],
    ['untouched with target', { verb: 'untouched', target: { land: 'Quarry' }, params: {} }],
    ['hard ban hide labels', { verb: 'light', target: { land: 'Quarry' }, params: { hideLabels: true } }],
    ['hard ban fabricate edge', { verb: 'fabricate', target: { land: 'Quarry' }, params: {} }],
    ['hard ban text edit', { verb: 'note.edit', target: { node: 'note:a.md' }, params: {} }],
  ];

  for (const [label, dir] of badCases) {
    const res = validateDirectives([dir], { scope: 'graph', graph: 'atlas', agent: 'claude' });
    assert.equal(res.valid.length, 0, `${label} must be refused, got valid=${JSON.stringify(res.valid)}`);
    assert.ok(res.refused.length > 0, `${label} must record a refusal reason`);
  }

  // state.lands validation refuses unknown land names and accepts known lands
  const state = { lands: [{ id: 'Quarry', name: 'Quarry' }, { id: 'Harbor', name: 'Harbor' }, { id: 'Books', name: 'Books' }] };
  const landCheck = validateDirectives(
    [
      { verb: 'shut', target: { land: 'Quarry' }, params: {} },
      { verb: 'shut', target: { land: 'InventedLand' }, params: {} },
      { verb: 'only', target: { lands: ['Quarry', 'GhostLand'] }, params: {} },
    ],
    { scope: 'graph', graph: 'atlas', agent: 'claude', state }
  );
  assert.equal(landCheck.valid.length, 1);
  assert.equal(landCheck.valid[0].target.land, 'Quarry');
  assert.equal(landCheck.refused.length, 2);
});

// 4. Shell `graph.direct` wraps Atlas directives cleanly and `POST /api/arrange` works end-to-end with stand-in agent.
await check('graph.direct and POST /api/arrange validate and sign Atlas directives with stand-in agent', async () => {
  const shellRes = validateDirectives(
    [
      {
        verb: 'graph.direct',
        target: { graph: 'atlas' },
        params: {
          list: [
            { verb: 'only', target: { lands: ['Quarry', 'Books'] }, params: { neighbours: true }, why: 'Show Quarry and Books.' },
            { verb: 'point', target: { node: 'note:Quarry/ridge.md' }, params: { text: 'Key seam' }, why: 'Mark the ridge note.' },
            { verb: 'colour', target: { land: 'Quarry' }, params: { colour: '#ff0000' }, why: 'Bad hex should drop.' },
          ],
        },
        why: 'Focus Quarry and Books.',
      },
    ],
    { scope: 'shell', agent: 'codex' }
  );
  assert.equal(shellRes.valid.length, 1, 'valid inner directives survive graph.direct');
  assert.equal(shellRes.valid[0].target.graph, 'atlas');
  assert.equal(shellRes.valid[0].params.list.length, 2);
  assert.equal(shellRes.refused.length, 1, 'bad inner hex colour is refused');

  // Stand-in agent round-trip through POST /api/arrange
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-atlas-vocab-'));
  let srv = null;
  try {
    await ensureArchiveLayout(dir);
    let capturedPrompt = '';
    setAgentRunner(async ({ prompt }) => {
      capturedPrompt = prompt;
      return JSON.stringify({
        say: 'Focused Quarry and marked the ridge note.',
        do: [
          { verb: 'only', target: { land: 'Quarry' }, params: { neighbours: true }, why: 'Focus Quarry.' },
          { verb: 'point', target: { node: 'note:Quarry/ridge.md' }, params: { text: 'Seam entry' }, why: 'Point at ridge.' },
          { verb: 'colour', target: { land: 'Quarry' }, params: { colour: '#123456' }, why: 'Refused hex.' },
        ],
      });
    });

    srv = await startServer({ archiveDir: dir, port: 0, host: '127.0.0.1' });
    const res = await fetch(`http://127.0.0.1:${srv.port}/api/arrange`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Alexandria-Token': srv.token },
      body: JSON.stringify({
        agent: 'claude',
        request: 'show me only Quarry and mark the ridge note',
        place: 'graph',
        graph: 'atlas',
        state: {
          theme: 'mordant',
          light: 'day',
          lands: [{ id: 'Quarry', name: 'Quarry' }, { id: 'Harbor', name: 'Harbor' }],
        },
      }),
    });
    assert.equal(res.status, 200);
    const sse = await res.text();
    const doneBlock = sse.split('\n\n').find((b) => b.includes('event: done'));
    assert.ok(doneBlock, 'arrange stream must emit done event');
    const doneLine = doneBlock.split('\n').find((l) => l.startsWith('data:'));
    const done = JSON.parse(doneLine.slice(5).trim());
    assert.match(capturedPrompt, /Graph Vocabulary \(atlas\)/);
    assert.equal(done.scope, 'graph');
    assert.equal(done.graph, 'atlas');
    assert.equal(done.do.length, 2);
    assert.equal(done.do[0].verb, 'only');
    assert.equal(done.do[1].verb, 'point');
    assert.equal(done.refused.length, 1);
  } finally {
    resetAgentRunner();
    if (srv) await srv.close().catch(() => {});
    try { closeArchiveIndex(dir); } catch {}
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
});

// 5. Drawing-side arranged.js executes all 10 verbs, signs batches, and restores cleanly on one Step back and untouched.
await check('arranged.js executes all 10 Atlas verbs, signs log, and undoes each batch in one Step back', async () => {
  const nodes = [
    { id: 'note:Quarry/ridge.md', ref: 'note:Quarry/ridge.md', label: 'Ridge', land: 'Quarry' },
    { id: 'note:Quarry/chalk.md', ref: 'note:Quarry/chalk.md', label: 'Chalk', land: 'Quarry' },
    { id: 'note:Harbor/jetty.md', ref: 'note:Harbor/jetty.md', label: 'Jetty', land: 'Harbor' },
    { id: 'w-salt', ref: 'w-salt', label: 'Salt Roads', land: 'Books' },
  ];
  const edges = [{ source: 0, target: 2, kind: 'mentions' }, { source: 2, target: 3, kind: 'links' }];
  const lands = [
    { id: 'Quarry', name: 'Quarry', parent: -1, depth: 0, kids: [], own: [0, 1], all: 2 },
    { id: 'Harbor', name: 'Harbor', parent: -1, depth: 0, kids: [], own: [2], all: 1 },
    { id: 'Books', name: 'Books', parent: -1, depth: 0, kids: [], own: [3], all: 1 },
  ];
  const landOf = new Int32Array([0, 0, 1, 2]);
  const tied = [[0], [], [0, 1], [1]];
  const membersOf = k => lands[k].own.slice();
  const at = new Float32Array([0, 0, 20, 0, 100, 0, 200, 0, 10, 0, 100, 0, 200, 0]);
  const look = { night: false, ground: [0.95, 0.93, 0.88], ink: [0.14, 0.12, 0.1], accent: [0.65, 0.25, 0.12] };
  let cam = { x: 0, y: 0, k: 0.5 };
  const held = new Map();
  let visualChanges = 0;

  const arr = createArranged({
    nodes, edges, lands, landOf, tied, membersOf,
    getAt: () => at,
    getLook: () => look,
    getView: () => ({ ...cam }),
    setView: v => { cam = { ...v }; },
    frameLand: (k, z) => { cam = { x: at[2 * (nodes.length + k)], y: 0, k: z ?? 1.5 }; },
    frameNodes: (list, z) => { cam = { x: at[2 * list[0]], y: 0, k: z ?? 2 }; },
    frameWhole: () => { cam = { x: 0, y: 0, k: 0.5 }; },
    holdNode: (i, x, y) => held.set(i, [x, y]),
    dropNode: i => held.delete(i),
    onVisualChange: () => { visualChanges++; },
  });

  // Batch 1: colour + light + point + ring + go
  const b1 = await arr.direct([
    { agent: 'claude', verb: 'colour', target: { land: 'Quarry' }, params: { colour: 'ochre' }, why: 'Tint Quarry.' },
    { agent: 'claude', verb: 'light', target: { node: 'note:Quarry/ridge.md' }, params: { neighbours: true } },
    { agent: 'claude', verb: 'point', target: { node: 'note:Quarry/ridge.md' }, params: { text: 'Start here' } },
    { agent: 'claude', verb: 'ring', target: { lands: ['Quarry', 'Harbor'] }, params: { label: 'Coastal pair' } },
    { agent: 'claude', verb: 'go', target: { land: 'Quarry' }, params: { zoom: 2.1 } },
  ]);
  assert.equal(b1.ok, true);
  assert.equal(b1.applied, 5);
  assert.equal(arr.log().length, 1);
  assert.equal(arr.log()[0].agent, 'claude');
  assert.ok(arr.colorOfLand(0), 'Quarry should have ochre tint');
  assert.ok(arr.litSet().has(0) && arr.litSet().has(2) && !arr.litSet().has(3), 'light with neighbours lights ridge + jetty');
  assert.equal(cam.k, 2.1);
  const marks1 = arr.notesForFrame(['#885522', '#225588', '#336633']);
  assert.ok(marks1.some(m => m.kind === 'arrow' && m.text === 'Start here' && m.by === 'claude'));
  assert.ok(marks1.some(m => m.kind === 'ring' && m.text === 'Coastal pair' && m.by === 'claude'));

  // Batch 2: gather + shut + only
  const b2 = await arr.direct([
    { agent: 'codex', verb: 'gather', target: { nodes: ['note:Quarry/ridge.md', 'note:Harbor/jetty.md'] }, params: { name: 'Crossing' } },
    { agent: 'codex', verb: 'shut', target: { lands: ['Books'] }, params: {} },
    { agent: 'codex', verb: 'only', target: { lands: ['Quarry', 'Harbor'] }, params: { neighbours: false } },
  ]);
  assert.equal(b2.ok, true);
  assert.equal(b2.applied, 3);
  assert.equal(held.size, 2, 'gather holds its two nodes');
  assert.ok(arr.shutSet().has(2), 'Books is shut');
  assert.equal(arr.shutLandOfNode(3), 2);
  assert.ok(arr.onlySet().has(0) && arr.onlySet().has(2) && !arr.onlySet().has(3));
  const marks2 = arr.notesForFrame(['#885522', '#225588', '#336633']);
  assert.ok(marks2.some(m => m.kind === 'island' && m.land === 2 && m.count === 1));
  assert.ok(marks2.some(m => m.kind === 'name' && m.text === 'Crossing' && m.by === 'codex'));
  const easingMarks = arr.notesForFrame(['#885522', '#225588', '#336633'], new Float32Array([0, 0, 0.5]));
  const easingIsland = easingMarks.find(m => m.kind === 'island' && m.land === 2);
  assert.ok(easingIsland && Math.abs(easingIsland.alpha - 0.5) < 1e-6, 'shutProg drives smooth island alpha');

  // Batch 3: open Books
  const b3 = await arr.direct([{ agent: 'codex', verb: 'open', target: { land: 'Books' }, params: {} }]);
  assert.equal(b3.ok, true);
  assert.equal(arr.shutSet().size, 0);

  // One Step back undoes Batch 3 (Books shut again)
  assert.equal(arr.stepBack(), true);
  assert.ok(arr.shutSet().has(2));

  // Second Step back undoes Batch 2 (releases gather holds, clears only and shut, keeps Batch 1)
  assert.equal(arr.stepBack(), true);
  assert.equal(held.size, 0, 'Step back releases gathered nodes');
  assert.equal(arr.onlySet(), null);
  assert.equal(arr.shutSet().size, 0);
  assert.ok(arr.colorOfLand(0), 'Batch 1 tint stays until undone');

  // Third Step back undoes Batch 1 completely (camera, tint, light, point, ring all restored)
  assert.equal(arr.stepBack(), true);
  assert.equal(arr.colorOfLand(0), null);
  assert.equal(arr.litSet(), null);
  assert.equal(arr.notesForFrame([]).length, 0);
  assert.equal(cam.k, 0.5);
  assert.equal(arr.stepBack(), false, 'no further steps left');

  // Re-apply and test untouched()
  await arr.direct([{ agent: 'antigravity', verb: 'colour', target: { land: 'Harbor' }, params: { colour: 'verdigris' } }]);
  assert.ok(arr.colorOfLand(1));
  arr.untouched();
  assert.equal(arr.colorOfLand(1), null);
  assert.equal(arr.log().length, 0);
  assert.ok(visualChanges > 0);
});

// 6. Both classic and Atlas graph shapes carry unlinked `mentions` ties.
await check('both classic and Atlas graph shapes carry unlinked mentions edges', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-atlas-both-mentions-'));
  try {
    await ensureArchiveLayout(dir);
    const noteRoot = path.join(dir, 'memory', 'notes');
    await fs.mkdir(path.join(noteRoot, 'Quarry'), { recursive: true });
    await fs.mkdir(path.join(noteRoot, 'Harbor'), { recursive: true });
    await fs.writeFile(path.join(noteRoot, 'Harbor', 'Salt Bridge.md'), '# Salt Bridge\n\nOld limestone span.\n', 'utf8');
    await fs.writeFile(path.join(noteRoot, 'Quarry', 'Survey.md'), '# Survey\n\nWe measured the masonry beside Salt Bridge at low tide.\n', 'utf8');

    const classic = await getCachedGraph(dir, { seed: 1 });
    const atlas = await getCachedGraph(dir, { seed: 1, shape: 'atlas' });

    assert.ok(classic.edges.some(e => e.kind === 'mentions'), 'classic shape must carry mentions');
    assert.ok(atlas.edges.some(e => e.kind === 'mentions'), 'atlas shape must carry mentions');
    assert.ok(Array.isArray(atlas.lands) && atlas.lands.length >= 2, 'atlas shape carries unfolded lands');
    assert.equal(classic.lands, undefined, 'classic shape stays without lands');
  } finally {
    try { closeArchiveIndex(dir); } catch {}
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
});

// 7. Named pigments resolve strictly from each theme's own 7 `look.hues` (day and night).
await check('named pigments pick distinct hues from each theme palette (Zwischenraum, Habitus, Proof)', async () => {
  const named = ['ochre', 'verdigris', 'cobalt', 'carmine', 'slate', 'plum', 'olive'];
  const palettes = {
    zwischenraumDay: [
      [0.62, 0.56, 0.44], [0.46, 0.56, 0.53], [0.42, 0.48, 0.62],
      [0.63, 0.44, 0.46], [0.50, 0.52, 0.55], [0.55, 0.46, 0.57], [0.52, 0.57, 0.44],
    ],
    habitusNight: [
      [0.78, 0.66, 0.42], [0.42, 0.68, 0.60], [0.44, 0.56, 0.78],
      [0.78, 0.44, 0.48], [0.56, 0.60, 0.66], [0.66, 0.50, 0.72], [0.58, 0.68, 0.42],
    ],
  };
  for (const [themeName, hues] of Object.entries(palettes)) {
    const look = { night: themeName.endsWith('Night'), hues, accent: [0.6, 0.3, 0.2] };
    const picked = named.map(p => pigmentRgb(p, 'claude', look));
    for (let i = 0; i < picked.length; i++) {
      assert.ok(hues.includes(picked[i]), `${themeName} pigment ${named[i]} must come directly from look.hues`);
    }
    assert.equal(new Set(picked).size, 7, `${themeName} must assign 7 distinct theme hues to the 7 named pigments`);
  }
});

// 8. Unified chronological timeline: later wins (Open opens agent-shut, user colour overrides agent),
// Ctrl+Z/Ctrl+Shift+Z, agent-only Step back, Escape out of Only this, and user-only state.json persistence.
await check('unified timeline: later wins, agent Step back preserves user changes, Ctrl+Z/Shift+Z & reload work, Escape is not a step', async () => {
  const nodes = [
    { id: 'note:Quarry/a.md', ref: 'note:Quarry/a.md', label: 'A', land: 'Quarry' },
    { id: 'note:Harbor/b.md', ref: 'note:Harbor/b.md', label: 'B', land: 'Harbor' },
  ];
  const edges = [];
  const lands = [
    { id: 'Quarry', name: 'Quarry', parent: -1, depth: 0, kids: [], own: [0], all: 1 },
    { id: 'Harbor', name: 'Harbor', parent: -1, depth: 0, kids: [], own: [1], all: 1 },
  ];
  const landOf = new Int32Array([0, 1]);
  const tied = [[], []];
  const membersOf = k => lands[k].own.slice();
  const at = new Float32Array([0, 0, 100, 0, 0, 0, 100, 0]);
  const hues = [
    [0.7, 0.5, 0.2], [0.2, 0.6, 0.5], [0.2, 0.4, 0.8],
    [0.7, 0.2, 0.3], [0.5, 0.5, 0.6], [0.6, 0.3, 0.6], [0.4, 0.6, 0.2],
  ];
  // A colour is chosen by its family, as Legend does it; its number goes along for an earlier version.
  const families = ['ochre', 'teal', 'blue', 'red', 'rose', 'violet', 'green'];
  const byFamily = Object.fromEntries(families.map((name, i) => [name, hues[i]]));
  const look = { night: false, hues, families, byFamily, ground: [0.95, 0.93, 0.88], ink: [0.14, 0.12, 0.1], accent: [0.65, 0.25, 0.12] };
  const make = () => createArranged({
    nodes, edges, lands, landOf, tied, membersOf,
    getAt: () => at, getLook: () => look, getView: () => ({ x: 0, y: 0, k: 1 }),
  });

  const arr = make();
  // Agent shuts Harbor and colours Quarry ochre
  await arr.direct([
    { agent: 'claude', verb: 'shut', target: { land: 'Harbor' }, params: {} },
    { agent: 'claude', verb: 'colour', target: { land: 'Quarry' }, params: { colour: 'ochre' } },
  ], { entryId: 10, at: 1000 });
  assert.equal(arr.isLandShut(1), true);
  assert.deepEqual(arr.exportUserState().shut, {}, 'agent shut must never write into user state.json');

  // User opens Harbor and colours Quarry hue 2 (later wins over agent!)
  arr.recordUser({ kind: 'open', land: 'Harbor' });
  arr.recordUser({ kind: 'colour', land: 'Quarry', family: 'blue', hue: 2 });
  assert.equal(arr.isLandShut(1), false, 'user Open must open agent-shut land');
  assert.deepEqual(arr.colorOfLand(0), hues[2], 'user colour must override earlier agent colour');
  assert.equal(arr.exportUserState().shut.Harbor, undefined, 'user Open must not save Harbor as shut');

  // App's agent Step back undoes ONLY agent entry 10, preserving user's Quarry colour!
  assert.equal(arr.stepBackAgent(10), true);
  assert.deepEqual(arr.colorOfLand(0), hues[2], 'agent Step back must never undo user colour');

  // Escape out of Only this is not in the timeline
  arr.recordUser({ kind: 'only', land: 'Quarry' });
  assert.equal(arr.userOnlyLand(), 0);
  arr.clearUserOnly();
  assert.equal(arr.userOnlyLand(), -1);
  // Next Ctrl+Z undoes Quarry colour, NOT Only this
  const u1 = arr.undoLast();
  assert.equal(u1.ok, true);
  assert.equal(u1.entry.kind, 'colour');
  assert.equal(arr.colorOfLand(0), null);
  // Ctrl+Shift+Z redoes Quarry colour
  const r1 = arr.redoLast();
  assert.equal(r1.ok, true);
  assert.equal(r1.entry.kind, 'colour');
  assert.deepEqual(arr.colorOfLand(0), hues[2]);

  // Reload simulation: hydrateUser restores last 50 user changes + redo cleanly
  const saved = arr.exportUserState();
  const arr2 = make();
  arr2.hydrateUser(saved);
  assert.deepEqual(arr2.colorOfLand(0), hues[2]);
  assert.equal(arr2.undoLast().entry.kind, 'colour', 'Ctrl+Z after reload undoes user colour');
  assert.equal(arr2.redoLast().entry.kind, 'colour', 'Ctrl+Shift+Z after reload redoes user colour');
});

// 9. Privacy for Atlas stateForAgents and POST /api/arrange: closed folder inside open folder + closed note among open notes.
await check('stateForAgents and POST /api/arrange hide closed subfolder and closed note with zero count gap and refuse closed targets', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-atlas-priv-'));
  let srv = null;
  try {
    await ensureArchiveLayout(dir);
    const root = path.join(dir, 'memory', 'notes');
    await fs.mkdir(path.join(root, 'Open', 'ClosedSub'), { recursive: true });
    await fs.writeFile(path.join(root, 'Open', 'alpha.md'), '# Alpha\n\nOpen note alpha.\n', 'utf8');
    await fs.writeFile(path.join(root, 'Open', 'beta.md'), '# Beta\n\nOpen note beta.\n', 'utf8');
    await fs.writeFile(path.join(root, 'Open', 'secret-note.md'), '# Secret Note\n\nPrivate note among open ones.\n', 'utf8');
    await fs.writeFile(path.join(root, 'Open', 'ClosedSub', 'hidden.md'), '# Hidden\n\nInside closed subfolder.\n', 'utf8');

    await setExclusion(dir, 'note:Open/secret-note.md', true, { label: 'Secret Note' });
    await setExclusion(dir, 'note-folder:Open/ClosedSub', true, { label: 'ClosedSub' });

    const clientState = {
      graphName: 'Atlas',
      lands: [
        { id: 'Open', name: 'Open', notes: 4, parent: null },
        { id: 'Open/ClosedSub', name: 'ClosedSub', notes: 1, parent: 'Open' },
      ],
      motifs: ['Open', 'ClosedSub'],
      notes: [
        { id: 'note:Open/alpha.md', title: 'Alpha', land: 'Open' },
        { id: 'note:Open/secret-note.md', title: 'Secret Note', land: 'Open' },
      ],
    };

    const { state: safe } = await stateForAgents(dir, clientState);
    assert.equal(safe.lands.length, 1, 'ClosedSub must vanish from lands');
    assert.equal(safe.lands[0].id, 'Open');
    assert.equal(safe.lands[0].notes, 2, 'Open count must equal strictly open notes (2, no gap)');
    assert.deepEqual(safe.motifs, ['Open']);
    assert.deepEqual(safe.notes.map(n => n.id), ['note:Open/alpha.md']);

    // Stand-in agent tries to target the closed note and closed subfolder -> server refuses both
    setAgentRunner(async () => JSON.stringify({
      say: 'Tried closed targets and one open target.',
      do: [
        { verb: 'shut', target: { land: 'Open/ClosedSub' }, params: {} },
        { verb: 'point', target: { node: 'note:Open/secret-note.md' }, params: { text: 'Leaked' } },
        { verb: 'colour', target: { land: 'Open' }, params: { colour: 'ochre' } },
      ],
    }));

    srv = await startServer({ archiveDir: dir, port: 0, host: '127.0.0.1' });
    const res = await fetch(`http://127.0.0.1:${srv.port}/api/arrange`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Alexandria-Token': srv.token },
      body: JSON.stringify({ agent: 'claude', request: 'arrange Open', place: 'graph', graph: 'atlas', state: clientState }),
    });
    assert.equal(res.status, 200);
    const sse = await res.text();
    const doneBlock = sse.split('\n\n').find(b => b.includes('event: done'));
    const done = JSON.parse(doneBlock.split('\n').find(l => l.startsWith('data:')).slice(5).trim());
    assert.equal(done.do.length, 1, 'only the open target directive may survive');
    assert.equal(done.do[0].target.land, 'Open');
    assert.equal(done.refused.length, 2, 'both closed targets must be refused on server');

    // Legacy replayed agent entry without `at` must be older than user changes (never overrides user's Open/colour)
    const nodesLegacy = [
      { id: 'note:Plot/a.md', label: 'A', land: 'Plot', type: 'note' },
      { id: 'note:Harbor/b.md', label: 'B', land: 'Harbor', type: 'note' },
    ];
    const landsLegacy = [
      { id: 'Plot', name: 'Plot', parent: -1, depth: 0, own: [0], kids: [], all: 1 },
      { id: 'Harbor', name: 'Harbor', parent: -1, depth: 0, own: [1], kids: [], all: 1 },
    ];
    const legacy = createArranged({
      nodes: nodesLegacy,
      edges: [],
      lands: landsLegacy,
      landOf: new Int32Array([0, 1]),
      tied: [[], []],
      membersOf: k => landsLegacy[k].own,
      getAt: () => new Float32Array([0, 0, 100, 0, 0, 0, 100, 0]),
      getLook: () => ({ night: false, hues: [[0.8, 0.5, 0.2], [0.2, 0.6, 0.5], [0.3, 0.4, 0.8]] }),
      getView: () => ({ x: 0, y: 0, k: 1 }),
    });
    legacy.hydrateUser({
      changes: [{ id: 'u-1', ts: 1000, kind: 'open', land: 'Harbor' }],
      redo: [],
    });
    await legacy.direct([{ agent: 'claude', verb: 'shut', target: { land: 'Harbor' }, params: {} }], { entryId: 1, replay: true });
    assert.equal(legacy.isLandShut(1), false, 'replayed agent entry without timestamp must stay older than user Open');
  } finally {
    resetAgentRunner();
    if (srv) await srv.close().catch(() => {});
    try { closeArchiveIndex(dir); } catch {}
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
});

if (failed > 0) {
  console.log(`\n${failed} check(s) failed.`);
  process.exit(1);
}
console.log('\nAll graph-atlas-vocab checks passed.');
