#!/usr/bin/env node
// Two computers have an agent's entry, and something was done to it on one of them or on both. Whichever copy is yours:
// what was done later is not undone by the copy that knows nothing of it, and where nobody can say, you decide.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { addMemoryEntry, contestMemoryEntry, reviseMemoryEntry } from '../server/memory/index.mjs';
import { mergeJsonlContent } from '../server/sync/merge.mjs';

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

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-entries-'));
let made = 0;
/** An entry of an agent on one computer, and `on(...)`: its file after each of these acts, each on a computer of its own. */
async function entry(first = async () => {}) {
  const at = path.join(root, String((made += 1)));
  await ensureArchiveLayout(at);
  const { id } = await addMemoryEntry(at, 'claude', { kind: 'research', claim: 'Whales sleep upright.', question: 'Do they?', summary: 'Some do.', sure: 0.5, evidence: [] });
  await first(at, id);
  const file = (dir) => path.join(dir, 'memory', 'agents', 'claude', 'research.jsonl');
  return {
    as: await fs.readFile(file(at), 'utf8'),
    on: async (...acts) => {
      const out = [];
      for (const act of acts) {
        const dir = path.join(root, String((made += 1)));
        await fs.cp(at, dir, { recursive: true });
        await act(dir, id);
        out.push(await fs.readFile(file(dir), 'utf8'));
      }
      return out;
    },
  };
}
const merge = (a, b) => mergeJsonlContent(a, b, { domain: 'agent-memory' });
const both = (a, b) => [merge(a, b), merge(b, a)];
const line = (res) => {
  assert.equal(res.mergedText.trim().split('\n').length, 1);
  return JSON.parse(res.mergedText);
};
const answer = (text) => (dir, id) => contestMemoryEntry(dir, id, { text });
const revise = (patch) => (dir, id) => reviseMemoryEntry(dir, 'claude', id, patch);

try {
  await check('what was done on one computer is not undone by the copy of the other', async () => {
    const later = [
      ['the agent changed it', await entry(), revise({ sure: 0.9, summary: 'All of them do.', note: 'Seen again.' })],
      ['you answered once more', await entry(answer('No.')), answer('No, only sperm whales.')],
      ['you took your answer back', await entry(answer('A thing I should not have said.')), (dir, id) => contestMemoryEntry(dir, id, { text: '', stance: 'not-so' })],
    ];
    for (const [what, e, act] of later) {
      const [after] = await e.on(act);
      for (const res of both(after, e.as)) {
        assert.deepEqual(line(res), JSON.parse(after), what);
        assert.equal(res.recordConflicts.length, 0, what);
      }
    }
  });

  await check('two answers of yours, one on each computer: neither goes unseen, you decide', async () => {
    const e = await entry(answer('No.'));
    const [a, b] = await e.on(answer('No, only sperm whales.'), answer('Perhaps the young ones.'));
    for (const [res, mine] of [[merge(a, b), a], [merge(b, a), b]]) {
      assert.equal(res.recordConflicts.length, 1);
      assert.deepEqual(line(res), JSON.parse(mine), 'until then yours stays as it is');
    }
  });

  await check('the agent changed it differently on each computer: you decide', async () => {
    const e = await entry();
    const [a, b] = await e.on(revise({ summary: 'All of them do.' }), revise({ summary: 'None of them do.' }));
    for (const res of both(a, b)) assert.equal(res.recordConflicts.length, 1);
    // One without any steps was written by hand: it may be the earlier one or not.
    const hand = `${JSON.stringify({ ...JSON.parse(a), history: [], revisions: [], summary: 'I wrote this myself.' })}\n`;
    for (const res of both(hand, b)) assert.equal(res.recordConflicts.length, 1);
  });

  await check('steps of both computers that leave the entry as it is are all kept, under both names', async () => {
    const e = await entry();
    const [a, b] = await e.on(revise({ note: 'Read of it in the first book.' }), revise({ note: 'Read of it in the second book.' }));
    for (const res of both(a, b)) {
      assert.equal(res.recordConflicts.length, 0);
      const { history, revisions } = line(res);
      for (const note of ['Read of it in the first book.', 'Read of it in the second book.']) assert.equal(history.filter((h) => h.note === note).length, 1, note);
      assert.deepEqual(revisions, history);
    }
    const hand = (steps) => `${JSON.stringify({ id: 'cl-r-09', agent: 'claude', kind: 'research', claim: 'X', status: 'held', ...steps })}\n`;
    for (const res of both(hand({ history: 'From one.', revisions: ['First.'] }), hand({ history: 'From the other.', revisions: ['Second.'] }))) {
      const { history, revisions } = line(res);
      assert.deepEqual([[...history].sort(), [...revisions].sort()], [['From one.', 'From the other.'], ['First.', 'Second.']]);
    }
  });

  await check('an answer that you took back on one computer stays taken back', async () => {
    const said = { text: 'A thing I should not have said.', date: '2026-12-01', at: '2026-12-01T10:00:00.000Z' };
    const e = { id: 'cl-r-09', agent: 'claude', kind: 'research', claim: 'X', status: 'contested', reply: null };
    const a = JSON.stringify({ ...e, history: [{ note: 'one' }], replies: [{ ...said, cleared: true, clearedAt: '2026-12-02T10:00:00.000Z' }] });
    const b = JSON.stringify({ ...e, history: [{ note: 'two' }], replies: [said] });
    for (const res of both(a, b)) assert.deepEqual(line(res).replies.map((r) => r.cleared), [true]);
  });
} finally {
  await fs.rm(root, { recursive: true, force: true }).catch(() => {});
}
console.log(`failed: ${failed}`);
if (failed) process.exit(1);
