#!/usr/bin/env node
// An agent, or you, may write the lines in memory/agents/ by hand. Whatever is done to an entry afterwards adds a step to
// it and takes nothing away of what it had to say about its earlier ones.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { contestMemoryEntry, deleteMemoryEntry, getMemoryEntry, restoreMemoryEntry, retractMemoryEntry, reviseMemoryEntry } from '../server/memory/index.mjs';

let failed = 0;
async function check(name, fn) {
  try {
    await fn();
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`FAIL: ${name} — ${String(err?.message || err).replace(/\s+/g, ' ').trim().slice(0, 400)}`);
  }
}

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-steps-'));
let made = 0;
const ID = 'cl-u-001';
/** An archive with one entry that has these steps. */
async function entryWith(steps, kind = 'understanding') {
  const dir = path.join(root, String((made += 1)));
  await ensureArchiveLayout(dir);
  const file = path.join(dir, 'memory', 'agents', 'claude', kind === 'hypothesis' ? 'hypotheses.jsonl' : 'understanding.jsonl');
  await fs.mkdir(path.dirname(file), { recursive: true });
  const line = { id: ID, agent: 'claude', kind, claim: 'You read in the evening.', about: 'you', sure: 0.7, evidence: [], status: 'held', created: '2026-12-01', updated: '2026-12-01', ...steps };
  await fs.writeFile(file, `${JSON.stringify(line)}\n`);
  return { dir, read: async () => JSON.parse(await fs.readFile(file, 'utf8')) };
}

const SHAPES = {
  'sentences instead of records': { history: ['At first I thought in the morning.', { date: '2026-12-01', sure: 0.5, note: 'Then not.' }] },
  'one text': { history: 'At first I thought in the morning.' },
  'one text under the other name': { revisions: 'At first I thought in the morning.' },
  'an empty list, and the steps under the other name': { history: [], revisions: [{ date: '2026-12-01', sure: 0.5, note: 'At first I thought in the morning.' }] },
  'two lists that say different things': { history: [{ date: '2026-12-01', sure: 0.5, note: 'At first I thought in the morning.' }], revisions: [{ date: '2026-11-30', sure: 0.4, note: 'I was told so.' }] },
};
const textsIn = (x) => (typeof x === 'string' ? [x] : x && typeof x === 'object' ? Object.entries(x).filter(([k]) => k !== 'date').flatMap(([, v]) => textsIn(v)) : []);
const DONE = {
  'forgotten and brought back': async (dir) => {
    await deleteMemoryEntry(dir, ID);
    await restoreMemoryEntry(dir, ID);
  },
  'the agent changes it': (dir) => reviseMemoryEntry(dir, 'claude', ID, { sure: 0.8, note: 'Seen again.' }),
  'you answer it': (dir) => contestMemoryEntry(dir, ID, { text: 'No, at noon.' }),
  'the agent withdraws it, and you bring it back': async (dir) => {
    await retractMemoryEntry(dir, 'claude', ID, 'It was wrong.');
    await restoreMemoryEntry(dir, ID);
  },
};

try {
  for (const [what, act] of Object.entries(DONE)) {
    await check(`${what}: every earlier step is still in its line`, async () => {
      for (const kind of ['understanding', 'hypothesis']) {
        for (const [shape, steps] of Object.entries(SHAPES)) {
          const { dir, read } = await entryWith(steps, kind);
          await act(dir);
          const line = await read();
          for (const text of textsIn(steps)) {
            assert.ok(textsIn({ history: line.history, revisions: line.revisions }).includes(text), `${kind}, ${shape}: "${text}" is gone`);
          }
          assert.ok(line.history.length > 1 && typeof line.history.at(-1).note === 'string', `${kind}, ${shape}: the new step stands last`);
          const shown = await getMemoryEntry(dir, ID);
          assert.ok(shown.history.every((h) => h && typeof h === 'object' && typeof h.sure === 'number'), 'and what is shown are records');
        }
      }
    });
  }

  await check('steps that are the same under both names stay the same, and none is there twice', async () => {
    const steps = [{ date: '2026-12-01', sure: 0.5, confidence: 0.5, note: 'First.' }];
    const { dir, read } = await entryWith({ history: steps, revisions: steps });
    for (const act of Object.values(DONE)) await act(dir);
    const line = await read();
    assert.deepEqual(line.revisions, line.history);
    assert.equal(line.history.length, 1 + 5);
    assert.deepEqual(line.history[0], steps[0]);
  });
} finally {
  await fs.rm(root, { recursive: true, force: true }).catch(() => {});
}
console.log(`failed: ${failed}`);
if (failed) process.exit(1);
