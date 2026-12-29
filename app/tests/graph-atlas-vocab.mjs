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

if (failed > 0) {
  console.log(`\n${failed} check(s) failed.`);
  process.exit(1);
}
console.log('\nAll graph-atlas-vocab checks passed.');
