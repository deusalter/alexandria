import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ensureArchiveLayout, loadArchive } from '../server/archive.mjs';
import { createMemoryEntry } from '../server/writes.mjs';
import {
  addMemoryEntry,
  listAgentMemory,
  getMemoryEntry,
  reviseMemoryEntry,
  retractMemoryEntry,
  contestMemoryEntry,
  restoreMemoryEntry,
  deleteMemoryEntry,
  clearAgentMemory,
  selectRelevantMemory,
  getExclusions,
  setExclusion,
  isExcluded,
  filterOutboundItems,
  previewOutbound,
  recordOutbound,
  listOutbound,
  proposeNote,
  listProposedNotes,
  updateProposedNoteStatus,
  deleteProposedNote,
} from '../server/memory/index.mjs';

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

async function main() {
  const archiveDir = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-agents-memory-test-'));

  try {
    await ensureArchiveLayout(archiveDir);

    // Seed a human memory entry so we can verify agent memory never mixes with it.
    await createMemoryEntry(archiveDir, {
      title: 'Human private journal',
      body: 'My own words that must stay untouched.',
      date: '2026-12-20',
    });

    await check('Agent memory: add, list, get with design:mind shape and archive compatibility', async () => {
      const e1 = await addMemoryEntry(archiveDir, 'claude', {
        claim: 'You return to whiteness whenever a passage questions perception.',
        about: 'you',
        sure: 0.72,
        evidence: [
          { ref: 't-moby-dick-42:3', quote: 'It was the whiteness of the whale', for: true },
        ],
        note: 'Noticed across two sessions.',
      });

      assert.equal(e1.id, 'cl-u-01');
      assert.equal(e1.agent, 'claude');
      assert.equal(e1.about, 'you');
      assert.equal(e1.sure, 0.72);
      assert.equal(e1.confidence, 0.72);
      assert.equal(e1.status, 'held');
      assert.equal(e1.reply, null);
      assert.equal(e1.evidence.length, 1);
      assert.equal(e1.evidence[0].for, true);
      assert.equal(e1.evidence[0].weight, 1);
      assert.equal(e1.history.length, 1);

      const e2 = await addMemoryEntry(archiveDir, 'codex', {
        kind: 'hypothesis',
        claim: 'Melville shifts from natural history to metaphysics in paragraph 4.',
        about: 'work',
        sure: 0.85,
        evidence: [
          { ref: 't-moby-dick-42:4', quote: 'Or is it, that as in essence whiteness is not so much a color', for: true },
        ],
      });
      assert.equal(e2.id, 'cx-h-01');
      assert.equal(e2.about, 'work');
      assert.equal(e2.status, 'held');

      const all = await listAgentMemory(archiveDir);
      assert.equal(all.length, 2);

      const claudeOnly = await listAgentMemory(archiveDir, { agent: 'claude' });
      assert.equal(claudeOnly.length, 1);
      assert.equal(claudeOnly[0].id, 'cl-u-01');

      const fetched = await getMemoryEntry(archiveDir, 'cx-h-01');
      assert.equal(fetched.claim, e2.claim);

      // Verify loadArchive() reads them cleanly and keeps human memory completely separate.
      const loaded = await loadArchive(archiveDir);
      assert.equal(loaded.memories.length, 1);
      assert.equal(loaded.memories[0].title, 'Human private journal');
      assert.equal(loaded.agentMemory.claude.understanding.length, 1);
      assert.equal(loaded.agentMemory.codex.hypotheses.length, 1);
    });

    await check('Agent memory: revise and withdraw enforce ownership and keep history', async () => {
      await assert.rejects(
        () => reviseMemoryEntry(archiveDir, 'codex', 'cl-u-01', { sure: 0.2 }),
        (err) => err && err.statusCode === 403
      );

      const revised = await reviseMemoryEntry(archiveDir, 'claude', 'cl-u-01', {
        claim: 'You return to whiteness as an epistemological problem, not merely an aesthetic one.',
        sure: 0.81,
        evidence: [{ ref: 't-phaedrus-274:9', quote: 'memory', for: false }],
        note: 'Refined after reading Phaedrus.',
      });
      assert.equal(revised.sure, 0.81);
      assert.equal(revised.evidence.length, 2);
      assert.equal(revised.evidence[1].for, false);
      assert.equal(revised.evidence[1].weight, -1);
      assert.equal(revised.history.length, 2);

      await assert.rejects(
        () => retractMemoryEntry(archiveDir, 'antigravity', 'cl-u-01', 'wrong'),
        (err) => err && err.statusCode === 403
      );

      const withdrawn = await retractMemoryEntry(archiveDir, 'claude', 'cl-u-01', 'Overstated the pattern.');
      assert.equal(withdrawn.status, 'withdrawn');
      assert.equal(withdrawn.sure, 0);
      assert.equal(withdrawn.history.length, 3);
      assert.equal(withdrawn.history[2].action, 'withdrawn');

      const activeOnly = await listAgentMemory(archiveDir, { agent: 'claude', includeWithdrawn: false });
      assert.equal(activeOnly.length, 0);
    });

    await check('Agent memory: person can contest with verbatim reply, restore, and delete to trash', async () => {
      const verbatim = '  Not quite — I care about blank space on charts, not whiteness in general.  ';
      const contested = await contestMemoryEntry(archiveDir, 'cx-h-01', {
        text: verbatim,
        status: 'contested',
      });
      assert.equal(contested.status, 'contested');
      assert.equal(contested.reply.text, verbatim, 'Person reply must be kept word for word');

      const restored = await restoreMemoryEntry(archiveDir, 'cl-u-01');
      assert.equal(restored.status, 'held');
      assert.equal(restored.sure, 0.81, 'Restoring withdrawn entry recovers prior sure value');

      const del = await deleteMemoryEntry(archiveDir, 'cl-u-01');
      assert.equal(del.ok, true);
      const trashed = JSON.parse(await fs.readFile(del.trashPath, 'utf8'));
      assert.equal(trashed.entry.id, 'cl-u-01');
      assert.equal(await getMemoryEntry(archiveDir, 'cl-u-01'), null);

      // Human memory is still completely untouched on disk.
      const loaded = await loadArchive(archiveDir);
      assert.equal(loaded.memories.length, 1);
      assert.equal(loaded.memories[0].text[0], 'My own words that must stay untouched.');
    });

    await check('Agent memory: selectRelevantMemory prioritizes matching refs/topics and skips withdrawn', async () => {
      await addMemoryEntry(archiveDir, 'antigravity', {
        claim: 'You compare Darwinian variation to linguistic drift in essays.',
        about: 'work',
        sure: 0.78,
        evidence: [{ ref: 't-origin-1:2', quote: 'variation under domestication', for: true }],
      });
      await addMemoryEntry(archiveDir, 'antigravity', {
        claim: 'You prefer brief citations from Walden when drafting mornings.',
        about: 'you',
        sure: 0.65,
        evidence: [{ ref: 't-walden-1:1', quote: 'economy', for: true }],
      });
      const toWithdraw = await addMemoryEntry(archiveDir, 'antigravity', {
        claim: 'Withdrawn claim about Darwin.',
        about: 'work',
        sure: 0.9,
        evidence: [{ ref: 't-origin-1:2', quote: 'variation', for: true }],
      });
      await retractMemoryEntry(archiveDir, 'antigravity', toWithdraw.id, 'No longer held.');

      const picked = await selectRelevantMemory(archiveDir, 'antigravity', {
        prompt: 'How does variation work here?',
        anchorRef: 't-origin-1:2',
        limit: 2,
      });
      assert.equal(picked.length, 2);
      assert.match(picked[0].claim, /Darwinian variation/);
      assert.ok(!picked.some((e) => e.id === toWithdraw.id), 'Withdrawn entries must not seed conversations');

      const cleared = await clearAgentMemory(archiveDir, 'antigravity');
      assert.equal(cleared.deletedCount, 3);
      assert.equal((await listAgentMemory(archiveDir, { agent: 'antigravity' })).length, 0);
    });

    await check('Agent memory: validation rejects invalid confidence, agent, kind, and empty claim', async () => {
      await assert.rejects(
        () => addMemoryEntry(archiveDir, 'claude', { claim: 'Bad sure', sure: 1.5 }),
        (err) => err && err.statusCode === 400
      );
      await assert.rejects(
        () => addMemoryEntry(archiveDir, 'unknown-agent', { claim: 'Nope' }),
        (err) => err && err.statusCode === 400
      );
      await assert.rejects(
        () => addMemoryEntry(archiveDir, 'claude', { claim: '   ' }),
        (err) => err && err.statusCode === 400
      );
    });

    await check('Privacy: exclusions cascade from work to text/block and block outbound preview', async () => {
      const initial = await getExclusions(archiveDir);
      assert.deepEqual(initial.items, []);

      await setExclusion(archiveDir, 'w-walden', true, { label: 'Walden' });
      await setExclusion(archiveDir, 'h-2026-12-20', true, { label: 'Human private journal' });

      assert.equal(await isExcluded(archiveDir, 'w-walden'), true);
      assert.equal(await isExcluded(archiveDir, 't-walden-1'), true);
      assert.equal(await isExcluded(archiveDir, 't-walden-1:5'), true);
      assert.equal(await isExcluded(archiveDir, 'a-001', { workId: 'w-walden' }), true);
      assert.equal(await isExcluded(archiveDir, 'h-2026-12-20'), true);
      assert.equal(await isExcluded(archiveDir, 't-moby-dick-42:3'), false);

      const blockedPreview = await previewOutbound(archiveDir, {
        agent: 'claude',
        prompt: 'What does Thoreau mean here?',
        place: 'reader',
        anchor: { ref: 't-walden-1:5', workId: 'w-walden', quote: 'I lived alone, in the woods' },
      });
      assert.equal(blockedPreview.allowed, false);
      assert.match(blockedPreview.blockedReason, /never to be sent/i);
      assert.equal(blockedPreview.willSend.length, 0);
      assert.equal(blockedPreview.excluded.length, 1);

      const mixedPreview = await previewOutbound(archiveDir, {
        agent: 'claude',
        prompt: 'Compare these passages.',
        place: 'reader',
        anchor: { ref: 't-moby-dick-42:3', workId: 'w-moby-dick', quote: 'whiteness of the whale' },
        contextItems: [
          { ref: 't-moby-dick-42:4', workId: 'w-moby-dick', title: 'Moby-Dick ¶4', text: 'Next paragraph.' },
          { ref: 'h-2026-12-20', kind: 'memory', title: 'Human private journal', text: 'Secret note.' },
        ],
      });
      assert.equal(mixedPreview.allowed, true);
      assert.equal(mixedPreview.willSend.length, 2);
      assert.equal(mixedPreview.excluded.length, 1);
      assert.equal(mixedPreview.excluded[0].ref, 'h-2026-12-20');

      const filtered = await filterOutboundItems(archiveDir, [
        { ref: 't-walden-1:5', workId: 'w-walden' },
        { ref: 't-moby-dick-42:3', workId: 'w-moby-dick' },
      ]);
      assert.equal(filtered.allowed.length, 1);
      assert.equal(filtered.allowed[0].ref, 't-moby-dick-42:3');
      assert.equal(filtered.excluded.length, 1);

      // Removing exclusion re-allows access.
      await setExclusion(archiveDir, 'w-walden', false);
      assert.equal(await isExcluded(archiveDir, 't-walden-1:5'), false);
    });

    await check('Privacy: outbound ledger records and lists transmissions newest first', async () => {
      const r1 = await recordOutbound(archiveDir, {
        agent: 'claude',
        purpose: 'conversation',
        threadId: 's-01',
        place: 'reader',
        items: [{ ref: 't-moby-dick-42:3', title: 'Moby-Dick ¶3', text: 'Whiteness of the whale' }],
        excluded: [{ ref: 'h-2026-12-20', matchedExclusion: 'h-2026-12-20', reason: 'Private' }],
        promptChars: 42,
      });
      const r2 = await recordOutbound(archiveDir, {
        agent: 'codex',
        purpose: 'mcp:read_passage',
        place: 'mcp',
        items: [{ ref: 't-phaedrus-274:9', title: 'Phaedrus ¶9', text: 'Theuth and Thamus' }],
        promptChars: 0,
      });
      assert.equal(r1.id, 'out-0001');
      assert.equal(r2.id, 'out-0002');

      const all = await listOutbound(archiveDir);
      assert.equal(all.length, 2);
      assert.equal(all[0].id, 'out-0002');
      assert.equal(all[1].id, 'out-0001');

      const claudeOnly = await listOutbound(archiveDir, { agent: 'claude' });
      assert.equal(claudeOnly.length, 1);
      assert.equal(claudeOnly[0].threadId, 's-01');
    });

    await check('Proposals: agent proposed notes stay out of notes/ and support status updates + trash delete', async () => {
      const prop = await proposeNote(archiveDir, 'claude', {
        target: 't-moby-dick-42:3',
        textId: 't-moby-dick-42',
        workId: 'w-moby-dick',
        quote: 'whiteness of the whale',
        note: 'Echoes the blank chart motif.',
        reason: 'Connects to reading notes.',
      });
      assert.equal(prop.id, 'pn-001');
      assert.equal(prop.status, 'pending');

      // Person's notes directory remains empty.
      const noteFiles = await fs.readdir(path.join(archiveDir, 'notes'));
      assert.deepEqual(noteFiles, []);

      const list = await listProposedNotes(archiveDir, { status: 'pending' });
      assert.equal(list.length, 1);

      const updated = await updateProposedNoteStatus(archiveDir, 'pn-001', 'dismissed');
      assert.equal(updated.status, 'dismissed');

      const del = await deleteProposedNote(archiveDir, 'pn-001');
      assert.equal(del.ok, true);
      assert.equal((await listProposedNotes(archiveDir)).length, 0);
    });
  } finally {
    await fs.rm(archiveDir, { recursive: true, force: true }).catch(() => {});
  }

  console.log(`failed: ${failed}`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  console.log(`failed: ${Math.max(1, failed)}`);
  process.exit(1);
});
