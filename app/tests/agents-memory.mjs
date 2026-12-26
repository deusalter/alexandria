import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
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
  setAllowance,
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

const HERE = path.dirname(fileURLToPath(import.meta.url));
const APP_DIR = path.resolve(HERE, '..');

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

function runWorker(script) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--input-type=module', '-e', script], {
      cwd: APP_DIR,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => { out += d.toString('utf8'); });
    child.stderr.on('data', (d) => { err += d.toString('utf8'); });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolve(out);
      else reject(new Error(`Worker exited ${code}: ${err || out}`));
    });
  });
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

    await check('Agent memory: add, list, get with design:mind shape and UI hypothesis compatibility', async () => {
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
      assert.equal(e1.evidence[0].note, 'It was the whiteness of the whale');
      assert.equal(e1.history.length, 1);
      assert.equal(e1.history[0].confidence, 0.72);

      const e2 = await addMemoryEntry(archiveDir, 'codex', {
        kind: 'hypothesis',
        claim: 'Melville shifts from natural history to metaphysics in paragraph 4.',
        about: 'work',
        sure: 0.85,
        evidence: [
          { ref: 't-moby-dick-42:4', quote: 'Or is it, that as in essence whiteness is not so much a color', for: true },
        ],
      }, { stands: true });
      assert.equal(e2.id, 'cx-h-01');
      assert.equal(e2.history[0].confidence, 0.85);
      assert.equal(e2.evidence[0].note, 'Or is it, that as in essence whiteness is not so much a color');

      const all = await listAgentMemory(archiveDir);
      assert.equal(all.length, 2);

      const loaded = await loadArchive(archiveDir);
      assert.equal(loaded.memories.length, 1);
      assert.equal(loaded.agentMemory.codex.hypotheses.length, 1);
      assert.equal(typeof loaded.agentMemory.codex.hypotheses[0].history[0].confidence, 'number');
      assert.ok(loaded.agentMemory.codex.hypotheses[0].evidence[0].note.length > 0);
    });

    await check('Agent memory: revise and withdraw enforce ownership, preserve legacy status/confidence, and cannot overturn contest', async () => {
      // Ownership checks.
      await assert.rejects(
        () => reviseMemoryEntry(archiveDir, 'codex', 'cl-u-01', { sure: 0.2 }),
        (err) => err && err.statusCode === 403
      );
      await assert.rejects(
        () => retractMemoryEntry(archiveDir, 'antigravity', 'cx-h-01', 'wrong'),
        (err) => err && err.statusCode === 403
      );

      // Legacy confirmed-by-human record preserves status and history[].confidence on revision.
      const hypFile = path.join(archiveDir, 'memory', 'agents', 'codex', 'hypotheses.jsonl');
      const legacy = {
        id: 'cx-h-99',
        kind: 'hypothesis',
        claim: 'Legacy confirmed claim.',
        confidence: 0.9,
        status: 'confirmed-by-human',
        history: [{ date: '2026-01-01', confidence: 0.4, note: 'early' }],
        human: { date: '2026-01-02', stance: 'confirmed', text: 'Yes.' },
      };
      await fs.appendFile(hypFile, JSON.stringify(legacy) + '\n', 'utf8');

      await reviseMemoryEntry(archiveDir, 'codex', 'cx-h-99', { sure: 0.85, note: 'Added detail.' });
      const rawLines = (await fs.readFile(hypFile, 'utf8')).trim().split('\n').map((l) => JSON.parse(l));
      const savedLegacy = rawLines.find((x) => x.id === 'cx-h-99');
      assert.equal(savedLegacy.status, 'confirmed-by-human', 'Legacy human verdict must not be overwritten');
      assert.equal(savedLegacy.history[0].confidence, 0.4, 'Existing confidence history must stay intact');
      assert.equal(savedLegacy.history[1].confidence, 0.85);

      // Contesting blocks agent revision, while allowing agent withdrawal.
      const contested = await contestMemoryEntry(archiveDir, 'cl-u-01', { text: 'No, I do not.' });
      assert.equal(contested.status, 'contested');
      await assert.rejects(
        () => reviseMemoryEntry(archiveDir, 'claude', 'cl-u-01', { status: 'held', claim: 'Rewritten.', sure: 1 }),
        (err) => err && err.statusCode === 403
      );
      const withdrawn = await retractMemoryEntry(archiveDir, 'claude', 'cl-u-01', 'Withdrawing after contest.');
      assert.equal(withdrawn.status, 'withdrawn');
      assert.equal(withdrawn.reply.text, 'No, I do not.', 'Withdrawal keeps reader reply intact');
    });

    await check('Agent memory: reader words are kept verbatim, second replies are preserved, and restore archives cleared replies to trash', async () => {
      const first = '  First reply with exact spacing.  ';
      const second = 'Second reply refining the correction.';
      await contestMemoryEntry(archiveDir, 'cx-h-01', { text: first });
      const updated = await contestMemoryEntry(archiveDir, 'cx-h-01', { text: second });
      assert.equal(updated.reply.text, second);
      assert.equal(updated.replies.length, 2);
      assert.equal(updated.replies[0].text, first, 'First reply must remain preserved in replies[]');
      assert.equal(updated.replies[1].text, second);

      const restored = await restoreMemoryEntry(archiveDir, 'cx-h-01', { clearReply: true });
      assert.equal(restored.status, 'held');
      assert.equal(restored.reply, null);
      assert.equal(restored.replies.length, 2, 'Replies history stays intact');
      assert.ok(restored.replyTrashPath, 'Cleared reply must be copied to archive trash');
      const archived = JSON.parse(await fs.readFile(restored.replyTrashPath, 'utf8'));
      assert.equal(archived.reply.text, second);
      assert.equal(archived.replies[0].text, first);
    });

    await check('Agent memory: deleted IDs are never reused and hand-written entries without ID can be contested and deleted', async () => {
      const first = await addMemoryEntry(archiveDir, 'antigravity', { claim: 'First ag claim.' }, { stands: true });
      await deleteMemoryEntry(archiveDir, first.id);
      const second = await addMemoryEntry(archiveDir, 'antigravity', { claim: 'Second ag claim.' }, { stands: true });
      assert.notEqual(second.id, first.id, 'Deleted memory ID must never be reused');

      // Hand-written entries without explicit ids: deleting the first must pin the second's id
      // so exclusions stay attached and a repeat delete fails with 404.
      const handDir = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-hand-id-'));
      try {
        await ensureArchiveLayout(handDir);
        const f = path.join(handDir, 'memory', 'agents', 'claude', 'understanding.jsonl');
        await fs.writeFile(
          f,
          '{"title":"public","text":"public","about":"work","stands":true}\n{"title":"PRIVATE","text":"PRIVATE secret","about":"work","stands":true}\n',
          'utf8'
        );
        await setExclusion(handDir, 'cl-u-02', true);
        assert.deepEqual(
          (await selectRelevantMemory(handDir, 'claude', {})).map((e) => e.title),
          ['public']
        );
        await deleteMemoryEntry(handDir, 'cl-u-01');
        assert.deepEqual(
          (await selectRelevantMemory(handDir, 'claude', {})).map((e) => e.id),
          [],
          'PRIVATE entry must keep id cl-u-02 and remain excluded after cl-u-01 is deleted'
        );
        await assert.rejects(
          () => deleteMemoryEntry(handDir, 'cl-u-01'),
          (err) => err && err.statusCode === 404
        );
        const remaining = await listAgentMemory(handDir, { agent: 'claude' });
        assert.equal(remaining.length, 1);
        assert.equal(remaining[0].id, 'cl-u-02');
        await deleteMemoryEntry(handDir, 'cl-u-02');
        assert.equal((await listAgentMemory(handDir, { agent: 'claude' })).length, 0);

        // Empty-string id ("id":"") is also pinned cleanly and does not leak private entry.
        const emptyIdDir = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-empty-id-'));
        try {
          await ensureArchiveLayout(emptyIdDir);
          await fs.writeFile(
            path.join(emptyIdDir, 'memory', 'agents', 'claude', 'understanding.jsonl'),
            '{"id":"","title":"public","text":"public","about":"work","stands":true}\n{"id":"","title":"PRIVATE","text":"PRIVATE secret","about":"work","stands":true}\n',
            'utf8'
          );
          await setExclusion(emptyIdDir, 'cl-u-02', true);
          await deleteMemoryEntry(emptyIdDir, 'cl-u-01');
          assert.deepEqual((await selectRelevantMemory(emptyIdDir, 'claude', {})).map((e) => e.id), []);
        } finally {
          await fs.rm(emptyIdDir, { recursive: true, force: true }).catch(() => {});
        }

        // Hand-written id-less entry appended after deleting cl-u-01 never duplicates existing explicit cl-u-02.
        const dupDir = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-dup-id-'));
        try {
          await ensureArchiveLayout(dupDir);
          const a1 = await addMemoryEntry(dupDir, 'claude', { kind: 'understanding', claim: 'first' }, { stands: true });
          await addMemoryEntry(dupDir, 'claude', { kind: 'understanding', claim: 'second' }, { stands: true });
          await deleteMemoryEntry(dupDir, a1.id);
          await fs.appendFile(
            path.join(dupDir, 'memory', 'agents', 'claude', 'understanding.jsonl'),
            '{"title":"hand written","text":"hand written","about":"work","stands":true}\n',
            'utf8'
          );
          const allDup = await listAgentMemory(dupDir, { agent: 'claude' });
          assert.equal(new Set(allDup.map((x) => x.id)).size, 2, 'Synthetic id must not duplicate existing explicit id');
          assert.ok(!allDup.some((x) => x.id === a1.id), 'Synthetic id must not reuse a trashed id');
          const loadedDup = await loadArchive(dupDir);
          assert.equal(new Set(loadedDup.agentMemory.claude.understanding.map((x) => x.id)).size, 2);
          assert.ok(!loadedDup.agentMemory.claude.understanding.some((x) => x.id === a1.id));
        } finally {
          await fs.rm(dupDir, { recursive: true, force: true }).catch(() => {});
        }
      } finally {
        await fs.rm(handDir, { recursive: true, force: true }).catch(() => {});
      }

      // Agent cannot rewrite a confirmed entry's claim, even after retract + restore, or a held entry with a reply.
      const confEntry = await addMemoryEntry(archiveDir, 'claude', { kind: 'hypothesis', claim: 'You like A.' }, { stands: true });
      await contestMemoryEntry(archiveDir, confEntry.id, { stance: 'confirmed', text: 'Yes, A.' });
      await assert.rejects(
        () => reviseMemoryEntry(archiveDir, 'claude', confEntry.id, { claim: 'Changed claim.', replaceEvidence: true, evidence: [] }),
        (err) => err && err.statusCode === 403
      );
      await retractMemoryEntry(archiveDir, 'claude', confEntry.id, 'Testing retract.');
      const restoredConf = await restoreMemoryEntry(archiveDir, confEntry.id);
      assert.equal(restoredConf.rawStatus, 'confirmed-by-human');
      assert.equal(restoredConf.human.stance, 'confirmed');
      await assert.rejects(
        () => reviseMemoryEntry(archiveDir, 'claude', confEntry.id, { claim: 'Rewritten after restore.' }),
        (err) => err && err.statusCode === 403
      );

      const heldWithReply = await addMemoryEntry(archiveDir, 'claude', { claim: 'You like A.' }, { stands: true });
      await contestMemoryEntry(archiveDir, heldWithReply.id, { status: 'held', text: 'Yes, A.' });
      await assert.rejects(
        () => reviseMemoryEntry(archiveDir, 'claude', heldWithReply.id, { claim: 'B' }),
        (err) => err && err.statusCode === 403
      );

      // Status-only confirmed-by-human / rejected-by-human (with no human.stance field) stays protected across retract & restore.
      const hypPath = path.join(archiveDir, 'memory', 'agents', 'codex', 'hypotheses.jsonl');
      await fs.appendFile(
        hypPath,
        JSON.stringify({ id: 'cx-h-77', kind: 'hypothesis', claim: 'Status-only confirmed.', confidence: 0.9, status: 'confirmed-by-human' }) + '\n',
        'utf8'
      );
      await retractMemoryEntry(archiveDir, 'codex', 'cx-h-77', 'Retracting.');
      await assert.rejects(
        () => reviseMemoryEntry(archiveDir, 'codex', 'cx-h-77', { claim: 'Rewritten while withdrawn.' }),
        (err) => err && err.statusCode === 403
      );
      const restoredStatusOnly = await restoreMemoryEntry(archiveDir, 'cx-h-77');
      assert.equal(restoredStatusOnly.rawStatus, 'confirmed-by-human');
      await assert.rejects(
        () => reviseMemoryEntry(archiveDir, 'codex', 'cx-h-77', { claim: 'Rewritten after restore.' }),
        (err) => err && err.statusCode === 403
      );

      // Newer rejected/contested verdict replaces stale statusBeforeWithdraw from an earlier confirmation.
      const seq = await addMemoryEntry(archiveDir, 'codex', { kind: 'hypothesis', claim: 'Sequence claim.' }, { stands: true });
      await contestMemoryEntry(archiveDir, seq.id, { stance: 'confirmed', text: 'Yes.' });
      await retractMemoryEntry(archiveDir, 'codex', seq.id, 'Retract.');
      await contestMemoryEntry(archiveDir, seq.id, { stance: 'rejected', text: 'No, that is wrong.' });
      const seqRestored = await restoreMemoryEntry(archiveDir, seq.id);
      assert.equal(seqRestored.rawStatus, 'held');
      assert.equal(seqRestored.human.stance, 'restored');
      assert.equal(seqRestored.human.text, 'No, that is wrong.');

      // Status-only rejected-by-human stays rejected when undoing an agent's withdrawal; a second explicit restore lifts it.
      await fs.appendFile(
        hypPath,
        JSON.stringify({ id: 'cx-h-78', kind: 'hypothesis', claim: 'Status-only rejected.', confidence: 0.2, status: 'rejected-by-human' }) + '\n',
        'utf8'
      );
      await retractMemoryEntry(archiveDir, 'codex', 'cx-h-78', 'Retract.');
      const firstRestoreRej = await restoreMemoryEntry(archiveDir, 'cx-h-78');
      assert.equal(firstRestoreRej.rawStatus, 'rejected-by-human');
      await assert.rejects(
        () => reviseMemoryEntry(archiveDir, 'codex', 'cx-h-78', { claim: 'Rewritten.' }),
        (err) => err && err.statusCode === 403
      );
      const secondRestoreRej = await restoreMemoryEntry(archiveDir, 'cx-h-78');
      assert.equal(secondRestoreRej.rawStatus, 'held');

      const confRes = await addMemoryEntry(archiveDir, 'claude', {
        kind: 'research',
        claim: 'Research Q',
        findings: ['A is true'],
        sources: [{ title: 'Good source' }],
      }, { stands: true });
      await contestMemoryEntry(archiveDir, confRes.id, { stance: 'confirmed', text: 'Yes, right.' });
      await assert.rejects(
        () => reviseMemoryEntry(archiveDir, 'claude', confRes.id, { findings: ['Opposite'], sources: [{ title: 'Other' }], about: 'you' }),
        (err) => err && err.statusCode === 403
      );

      // Restoring a contested entry allows the agent to revise it again while keeping the reader's words.
      const toRestore = await addMemoryEntry(archiveDir, 'claude', { claim: 'Restorable claim.' }, { stands: true });
      await contestMemoryEntry(archiveDir, toRestore.id, { text: 'Wait on this.' });
      const restoredEntry = await restoreMemoryEntry(archiveDir, toRestore.id);
      assert.equal(restoredEntry.status, 'held');
      const revisedAfterRestore = await reviseMemoryEntry(archiveDir, 'claude', toRestore.id, { sure: 0.75, note: 'Updated after restore.' });
      assert.equal(revisedAfterRestore.sure, 0.75);
      assert.equal(revisedAfterRestore.reply.text, 'Wait on this.');

      // Interpretation without target and quote-only evidence store '' instead of null.
      const noTarget = await addMemoryEntry(archiveDir, 'claude', {
        kind: 'interpretation',
        claim: 'No target.',
        evidence: [{ quote: 'only a quote' }],
      }, { stands: true });
      assert.equal(noTarget.target, '');
      assert.equal(noTarget.evidence[0].ref, '');
    });

    await check('Privacy: excluded books block preface ids, suffixed ids, bare block anchors, textId metadata, and agent memory citing excluded books', async () => {
      const privDir = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-priv-edge-'));
      try {
        await ensureArchiveLayout(privDir);
        // Create a real book with a custom non-standard text ID to verify archive-backed lookup too.
        await fs.mkdir(path.join(privDir, 'books', 'w-secret-diary', 'text'), { recursive: true });
        await fs.writeFile(
          path.join(privDir, 'books', 'w-secret-diary', 'meta.json'),
          JSON.stringify({ id: 'w-secret-diary', title: 'Secret Diary' }),
          'utf8'
        );
        await fs.writeFile(
          path.join(privDir, 'books', 'w-secret-diary', 'text', '001.json'),
          JSON.stringify({ id: 't-custom-frontmatter', blocks: [{ id: 't-custom-frontmatter:1', text: 'Private.' }] }),
          'utf8'
        );

        await setExclusion(privDir, 'w-moby-dick', true, { label: 'Moby-Dick' });
        await setExclusion(privDir, 'w-secret-diary', true, { label: 'Secret Diary' });

        for (const anchor of [
          { ref: 't-moby-dick-pre-1:1', quote: 'x' },
          { textId: 't-moby-dick-3-2', quote: 'x' },
          { textId: 't-moby-dick-3', block: 1, quote: 'secret' },
          { ref: 't-custom-frontmatter:1', quote: 'Private.' },
        ]) {
          const prev = await previewOutbound(privDir, { anchor });
          assert.equal(prev.allowed, false, `Expected anchor ${JSON.stringify(anchor)} to be blocked`);
        }

        const filtered = await filterOutboundItems(privDir, [
          { ref: 'a-1', textId: 't-moby-dick-3' },
          { ref: 'a-2', textId: 't-custom-frontmatter' },
        ]);
        assert.equal(filtered.allowed.length, 0);
        assert.equal(filtered.excluded.length, 2);

        // Agent memory referencing an excluded book or directly excluded must not be selected or sent.
        const memFromExcludedBook = await addMemoryEntry(privDir, 'claude', {
          claim: 'About the whale in Moby-Dick.',
          evidence: [{ ref: 't-moby-dick-3:1', quote: 'SECRET excluded passage' }],
        }, { stands: true });
        const memDirectExcluded = await addMemoryEntry(privDir, 'claude', {
          claim: 'Direct private memory about voyages.',
          evidence: [],
        }, { stands: true });
        await setExclusion(privDir, memDirectExcluded.id, true);

        const selected = await selectRelevantMemory(privDir, 'claude', { prompt: 'whale voyages' });
        assert.equal(selected.length, 0, 'selectRelevantMemory must skip excluded agent memories and memories citing excluded books');

        const memPreview = await previewOutbound(privDir, {
          memoryEntries: [memFromExcludedBook, memDirectExcluded],
        });
        assert.equal(memPreview.willSend.length, 0);
        assert.equal(memPreview.excluded.length, 2);

        // Evidence supplied with { textId, block } resolves ref and is blocked when owning book is excluded.
        await fs.mkdir(path.join(privDir, 'books', 'w-moby-dick', 'text'), { recursive: true });
        await fs.writeFile(
          path.join(privDir, 'books', 'w-moby-dick', 'meta.json'),
          JSON.stringify({ id: 'w-moby-dick', title: 'Moby-Dick' }),
          'utf8'
        );
        await fs.writeFile(
          path.join(privDir, 'books', 'w-moby-dick', 'text', '1.json'),
          JSON.stringify({ id: 't-moby-dick-1', blocks: [{ id: 't-moby-dick-1:1', text: 'SECRET' }] }),
          'utf8'
        );
        const memAnchorEv = await addMemoryEntry(privDir, 'claude', {
          claim: 'Ahab says SECRET',
          evidence: [{ textId: 't-moby-dick-1', block: 1, quote: 'SECRET' }],
        }, { stands: true });
        assert.equal(memAnchorEv.evidence[0].ref, 't-moby-dick-1:1');
        const anchorEvPrev = await previewOutbound(privDir, { memoryEntries: [memAnchorEv] });
        assert.equal(anchorEvPrev.willSend.length, 0);
        assert.equal(anchorEvPrev.excluded.length, 1);

        // Research source given via { textId } also resolves ref and is blocked when owning book is excluded.
        const memSourceEv = await addMemoryEntry(privDir, 'claude', {
          kind: 'research',
          claim: 'Research citing excluded book by textId',
          sources: [{ title: 'Chapter 1', textId: 't-moby-dick-1' }],
        }, { stands: true });
        assert.equal(memSourceEv.sources[0].ref, 't-moby-dick-1');
        const srcPrev = await previewOutbound(privDir, { memoryEntries: [memSourceEv] });
        assert.equal(srcPrev.willSend.length, 0);
        assert.equal(srcPrev.excluded.length, 1);

        // Excluding w-moby-dick must NOT block another book with a shared slug prefix (w-moby-dick-2, w-emma-lazarus).
        await fs.mkdir(path.join(privDir, 'books', 'w-moby-dick-2', 'text'), { recursive: true });
        await fs.writeFile(
          path.join(privDir, 'books', 'w-moby-dick-2', 'meta.json'),
          JSON.stringify({ id: 'w-moby-dick-2', title: 'Moby-Dick Vol 2' }),
          'utf8'
        );
        await fs.writeFile(
          path.join(privDir, 'books', 'w-moby-dick-2', 'text', '1.json'),
          JSON.stringify({ id: 't-moby-dick-2-1', blocks: [{ id: 't-moby-dick-2-1:1', text: 'Allowed.' }] }),
          'utf8'
        );
        const siblingPrev = await previewOutbound(privDir, {
          anchor: { textId: 't-moby-dick-2-1', quote: 'Allowed.' },
        });
        assert.equal(siblingPrev.allowed, true, 'Excluding w-moby-dick must not block w-moby-dick-2');

        await setExclusion(privDir, 'w-emma', true);
        const emmaSibling = await previewOutbound(privDir, {
          anchor: { textId: 't-emma-lazarus-1', quote: 'Give me your tired' },
        });
        // Even without w-emma-lazarus on disk, t-emma-lazarus-1 is not matched to w-emma (only knownWorks fail-closed would apply if unrelated; let's add w-emma-lazarus to disk).
        await fs.mkdir(path.join(privDir, 'books', 'w-emma-lazarus', 'text'), { recursive: true });
        await fs.writeFile(
          path.join(privDir, 'books', 'w-emma-lazarus', 'meta.json'),
          JSON.stringify({ id: 'w-emma-lazarus', title: 'Emma Lazarus' }),
          'utf8'
        );
        await fs.writeFile(
          path.join(privDir, 'books', 'w-emma-lazarus', 'text', '1.json'),
          JSON.stringify({ id: 't-emma-lazarus-1', blocks: [{ id: 't-emma-lazarus-1:1', text: 'Verse.' }] }),
          'utf8'
        );
        const emmaSiblingOnDisk = await previewOutbound(privDir, {
          anchor: { textId: 't-emma-lazarus-1', quote: 'Verse.' },
        });
        assert.equal(emmaSiblingOnDisk.allowed, true, 'Excluding w-emma must not block w-emma-lazarus');
        void emmaSibling;
      } finally {
        await fs.rm(privDir, { recursive: true, force: true }).catch(() => {});
      }
    });

    await check('Privacy: linked note/folder cascading and allow overrides (most specific wins)', async () => {
      await setExclusion(archiveDir, 'note-folder:obsidian-vault', true, { label: 'obsidian-vault' });
      assert.equal(await isExcluded(archiveDir, 'note:obsidian-vault/A/B/C.md'), true);
      assert.equal(await isExcluded(archiveDir, 'note-folder:obsidian-vault/A'), true);
      assert.equal(await isExcluded(archiveDir, 'note:other/file.md'), false);

      // Opt in a subfolder inside the excluded folder.
      await setAllowance(archiveDir, 'note-folder:obsidian-vault/public', true, { label: 'public' });
      assert.equal(await isExcluded(archiveDir, 'note:obsidian-vault/public/hello.md'), false);
      assert.equal(await isExcluded(archiveDir, 'note:obsidian-vault/private/secret.md'), true);

      // Re-exclude one specific note inside the opted-in subfolder.
      await setExclusion(archiveDir, 'note:obsidian-vault/public/draft.md', true);
      assert.equal(await isExcluded(archiveDir, 'note:obsidian-vault/public/draft.md'), true);
      assert.equal(await isExcluded(archiveDir, 'note:obsidian-vault/public/hello.md'), false);

      // Root folder exclusion.
      await setExclusion(archiveDir, 'note-folder:.', true);
      assert.equal(await isExcluded(archiveDir, 'note:other/file.md'), true);
      assert.equal(await isExcluded(archiveDir, 'note:obsidian-vault/public/hello.md'), false);
    });

    await check('Privacy: outbound ledger preserves full passage text and sha256 without truncation', async () => {
      const longPassage = 'A'.repeat(1200) + ' END-MARKER';
      const rec = await recordOutbound(archiveDir, {
        agent: 'claude',
        purpose: 'conversation',
        threadId: 's-01',
        place: 'reader',
        items: [{ ref: 't-phaedrus-1:1', title: 'Phaedrus ¶1', text: longPassage, start: 0, end: longPassage.length }],
        promptChars: 20,
      });
      assert.equal(rec.items[0].text, longPassage, 'Full passage text must be recorded verbatim');
      assert.equal(rec.items[0].chars, longPassage.length);
      assert.match(rec.items[0].sha256, /^[a-f0-9]{64}$/);
      assert.ok(rec.items[0].excerpt.length <= 320);

      const listed = await listOutbound(archiveDir, { agent: 'claude' });
      assert.equal(listed[0].items[0].text, longPassage);
    });

    await check('Cross-process concurrency: two processes writing 40 ledger + 40 memory entries each lose zero records and duplicate zero IDs', async () => {
      const concDir = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-conc-'));
      try {
        await ensureArchiveLayout(concDir);
        const modUrl = pathToFileURL(path.join(APP_DIR, 'server', 'memory', 'index.mjs')).href;
        const workerCode = (tag) => `
          import * as m from ${JSON.stringify(modUrl)};
          const d = ${JSON.stringify(concDir)};
          for (let i = 0; i < 40; i++) {
            await m.recordOutbound(d, { agent: 'claude', items: [{ ref: 't-a-1:1', text: '${tag}-' + i }] });
            await m.addMemoryEntry(d, 'claude', { claim: 'Claim ${tag}-' + i }, { stands: true });
          }
        `;
        await Promise.all([runWorker(workerCode('p1')), runWorker(workerCode('p2'))]);

        const outbound = await listOutbound(concDir, { limit: 200 });
        assert.equal(outbound.length, 80, `Expected 80 outbound records, got ${outbound.length}`);
        assert.equal(new Set(outbound.map((x) => x.id)).size, 80, 'Outbound IDs must be unique');

        const mems = await listAgentMemory(concDir, { agent: 'claude' });
        assert.equal(mems.length, 80, `Expected 80 memory entries, got ${mems.length}`);
        assert.equal(new Set(mems.map((x) => x.id)).size, 80, 'Memory IDs must be unique');
      } finally {
        await fs.rm(concDir, { recursive: true, force: true }).catch(() => {});
      }
    });

    await check('Proposals: agent proposed notes stay out of notes/ and never reuse deleted IDs', async () => {
      const prop1 = await proposeNote(archiveDir, 'claude', {
        target: 't-moby-dick-42:3',
        textId: 't-moby-dick-42',
        workId: 'w-moby-dick',
        quote: 'whiteness of the whale',
        note: 'Echoes the blank chart motif.',
      });
      assert.equal(prop1.id, 'pn-001');
      assert.deepEqual(await fs.readdir(path.join(archiveDir, 'notes')), []);

      const updated = await updateProposedNoteStatus(archiveDir, 'pn-001', 'dismissed');
      assert.equal(updated.status, 'dismissed');
      await deleteProposedNote(archiveDir, 'pn-001');

      const prop2 = await proposeNote(archiveDir, 'claude', {
        target: 't-moby-dick-42:4',
        note: 'Second proposal.',
      });
      assert.equal(prop2.id, 'pn-002', 'Deleted proposal ID must never be reused');
      assert.equal((await listProposedNotes(archiveDir)).length, 1);

      const cleared = await clearAgentMemory(archiveDir);
      assert.ok(cleared.deletedCount >= 1);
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
