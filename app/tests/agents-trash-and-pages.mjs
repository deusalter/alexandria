#!/usr/bin/env node
// Trash: what belongs to a note goes with it and comes back with it.
// Footnotes and earlier answers follow what the page says now.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { ensureArchiveLayout } from '../server/archive.mjs';
import { atomicWriteJson, ensureDir } from '../server/fs-atomic.mjs';
import { closeAllArchiveIndexes } from '../server/index-db.mjs';
import { streamAgentReply } from '../server/agents/cli.mjs';
import { chooseRule, projectRules, ruleReader } from '../server/agents/project-rules.mjs';
import { filterPriorTurnsForPrivacy, runConversationTurn } from '../server/agents/threads.mjs';
import { updateWorkMeta } from '../server/import/works.mjs';
import { patchManuscript } from '../server/manuscripts/draft.mjs';
import { createMcpDispatcher } from '../server/mcp/server.mjs';
import {
  exclusionsForAgents,
  filterOutboundItems,
  isMemoryEntryExcluded,
  loadArchiveExclusionMap,
  recordOutbound,
  setAllowance,
  setExclusion,
} from '../server/memory/privacy.mjs';
import { closeAllNoteIndexes, syncNoteIndex } from '../server/notes/index-db.mjs';
import { followNoteRules, learnNoteRules, waitForNoteRules } from '../server/notes/moved-outside.mjs';
import { setFoldersAgentAccess } from '../server/notes/privacy.mjs';
import { createNote, listTrash, restoreTrash, saveNote, trashPath } from '../server/notes/store.mjs';
import { createAnnotation, createManuscript, deleteAnnotation } from '../server/writes.mjs';

let failed = 0;
async function check(name, fn) {
  try {
    await fn();
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`FAIL: ${name} — ${String(err?.stack || err?.message || err).replace(/\s+/g, ' ').trim()}`);
  }
}

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-trash-pages-'));
let seq = 0;

async function makeArchive() {
  const dir = path.join(root, `a-${++seq}`);
  await ensureArchiveLayout(dir);
  const notes = path.join(dir, 'memory', 'notes');
  await ensureDir(notes);
  return { dir, notes };
}

async function mcpAsk(dir, name, args) {
  const mcp = createMcpDispatcher({ archiveDir: dir, agent: 'claude' });
  const res = await mcp.handleMessage({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } });
  return JSON.stringify(res?.result || res);
}

try {
  await check('trash: what belongs to a note goes with it and comes back with it', async () => {
    const { dir } = await makeArchive();
    await createNote(dir, { path: 'Vault/Lamp.md', content: '# Lamp\n\nFirst lantern note in the cove.\n' });
    await createNote(dir, { path: 'Public/Open.md', content: '# Open\n\nHarbour tide table.\n' });
    await setFoldersAgentAccess(dir, [{ folder: 'Vault', allowAgents: false }]);
    await setAllowance(dir, 'note:Vault/Lamp.md', true);
    await syncNoteIndex(dir, { force: true });

    assert.match(await mcpAsk(dir, 'read_passage', { ref: 'note:Vault/Lamp.md' }), /First lantern note/);

    const { trashed } = await trashPath(dir, 'Vault/Lamp.md');
    await createNote(dir, { path: 'Vault/Lamp.md', content: '# Lamp\n\nSecond quiet entry after trash.\n' });
    await syncNoteIndex(dir, { force: true });

    assert.doesNotMatch(await mcpAsk(dir, 'read_passage', { ref: 'note:Vault/Lamp.md' }), /Second quiet entry/);
    assert.doesNotMatch(await mcpAsk(dir, 'search_archive', { query: 'Second quiet entry', kind: 'linked-note' }), /Second quiet entry/);
    const filtered = await filterOutboundItems(dir, [{ ref: 'note:Vault/Lamp.md', kind: 'linked-note', text: 'Second quiet entry' }]);
    assert.equal(filtered.allowed.length, 0);

    // Restoring to its original path when free brings its rule back with it.
    await trashPath(dir, 'Vault/Lamp.md');
    await restoreTrash(dir, trashed.id);
    await syncNoteIndex(dir, { force: true });
    assert.match(await mcpAsk(dir, 'read_passage', { ref: 'note:Vault/Lamp.md' }), /First lantern note/);
  });

  await check('trash: two notes of one name', async () => {
    const { dir } = await makeArchive();
    await setFoldersAgentAccess(dir, [{ folder: 'Vault', allowAgents: false }]);

    await createNote(dir, { path: 'Vault/Draft.md', content: '# Draft\n\nQuiet first version.\n' });
    const first = (await trashPath(dir, 'Vault/Draft.md')).trashed;

    await createNote(dir, { path: 'Vault/Draft.md', content: '# Draft\n\nOpen second version.\n' });
    await setAllowance(dir, 'note:Vault/Draft.md', true);
    const second = (await trashPath(dir, 'Vault/Draft.md')).trashed;

    // Put back the first and throw it away again.
    await restoreTrash(dir, first.id);
    await syncNoteIndex(dir, { force: true });
    assert.doesNotMatch(await mcpAsk(dir, 'read_passage', { ref: 'note:Vault/Draft.md' }), /Quiet first version/);
    await trashPath(dir, 'Vault/Draft.md');

    // Put back the second: it is open again.
    await restoreTrash(dir, second.id);
    await syncNoteIndex(dir, { force: true });
    assert.match(await mcpAsk(dir, 'read_passage', { ref: 'note:Vault/Draft.md' }), /Open second version/);
  });

  await check('trash: unused rules stay behind', async () => {
    const { dir } = await makeArchive();
    await createNote(dir, { path: 'Public/Ledger.md', content: '# Ledger\n\nDockyard records for May.\n' });
    const exPath = path.join(dir, 'privacy', 'exclusions.json');
    await atomicWriteJson(exPath, {
      version: 1,
      updated: new Date().toISOString(),
      items: [],
      allow: [{ ref: 'note:Public/Ledger.md', kind: 'linked-note', label: 'Public/Ledger.md', added: '2026-12-30' }],
    });

    const { trashed } = await trashPath(dir, 'Public/Ledger.md');
    await setFoldersAgentAccess(dir, [{ folder: 'Public', allowAgents: false }]);
    await restoreTrash(dir, trashed.id);
    await syncNoteIndex(dir, { force: true });

    assert.doesNotMatch(await mcpAsk(dir, 'read_passage', { ref: 'note:Public/Ledger.md' }), /Dockyard records/);
    assert.doesNotMatch(await mcpAsk(dir, 'search_archive', { query: 'Dockyard records', kind: 'linked-note' }), /Dockyard records/);
  });

  await check('trash: later folder or broad rule wins on restore', async () => {
    // 1. Folder closed again while the note was in trash.
    {
      const { dir } = await makeArchive();
      await createNote(dir, { path: 'Field/Tide.md', content: '# Tide\n\nHarbour tide note alpha.\n' });
      await setFoldersAgentAccess(dir, [{ folder: 'Field', allowAgents: false }]);
      await setAllowance(dir, 'note:Field/Tide.md', true);
      const { trashed } = await trashPath(dir, 'Field/Tide.md');
      await setFoldersAgentAccess(dir, [{ folder: 'Field', allowAgents: false }]);
      await restoreTrash(dir, trashed.id);
      await syncNoteIndex(dir, { force: true });
      assert.doesNotMatch(await mcpAsk(dir, 'read_passage', { ref: 'note:Field/Tide.md' }), /Harbour tide note alpha/);
    }

    // 2. All notes closed before trash; the note's own folder closed while it was in trash.
    {
      const { dir } = await makeArchive();
      await createNote(dir, { path: 'Field/Tide.md', content: '# Tide\n\nHarbour tide note beta.\n' });
      await setExclusion(dir, 'all:linked-notes', true);
      await setAllowance(dir, 'note:Field/Tide.md', true);
      const { trashed } = await trashPath(dir, 'Field/Tide.md');
      await setFoldersAgentAccess(dir, [{ folder: 'Field', allowAgents: false }]);
      await restoreTrash(dir, trashed.id);
      await syncNoteIndex(dir, { force: true });
      assert.doesNotMatch(await mcpAsk(dir, 'read_passage', { ref: 'note:Field/Tide.md' }), /Harbour tide note beta/);
    }

    // 3. Subfolder closed before trash; parent folder closed while the note was in trash.
    {
      const { dir } = await makeArchive();
      await createNote(dir, { path: 'Top/Field/Tide.md', content: '# Tide\n\nHarbour tide note gamma.\n' });
      await setFoldersAgentAccess(dir, [{ folder: 'Top/Field', allowAgents: false }]);
      await setAllowance(dir, 'note:Top/Field/Tide.md', true);
      const { trashed } = await trashPath(dir, 'Top/Field/Tide.md');
      await setFoldersAgentAccess(dir, [{ folder: 'Top', allowAgents: false }]);
      await restoreTrash(dir, trashed.id);
      await syncNoteIndex(dir, { force: true });
      assert.doesNotMatch(await mcpAsk(dir, 'read_passage', { ref: 'note:Top/Field/Tide.md' }), /Harbour tide note gamma/);
    }

    // 4. Folder closed before trash; all notes, all folders, or all memory closed while it was in trash.
    for (const [label, closeLater] of [
      ['all-linked', (d) => setExclusion(d, 'all:linked-notes', true)],
      ['all-notes', (d) => setExclusion(d, 'all:notes', true)],
      ['all-memory', (d) => setExclusion(d, 'all:memory', true)],
      ['root-folder', (d) => setFoldersAgentAccess(d, [{ folder: '', allowAgents: false }])],
    ]) {
      const { dir } = await makeArchive();
      await createNote(dir, { path: 'Field/Tide.md', content: `# Tide\n\nHarbour tide note ${label}.\n` });
      await setFoldersAgentAccess(dir, [{ folder: 'Field', allowAgents: false }]);
      await setAllowance(dir, 'note:Field/Tide.md', true);
      const { trashed } = await trashPath(dir, 'Field/Tide.md');
      await closeLater(dir);
      await restoreTrash(dir, trashed.id);
      await syncNoteIndex(dir, { force: true });
      assert.doesNotMatch(await mcpAsk(dir, 'read_passage', { ref: 'note:Field/Tide.md' }), new RegExp(`Harbour tide note ${label}`), label);
    }
  });

  await check('questions follow folder changes', async () => {
    const { dir, notes } = await makeArchive();
    await createNote(dir, {
      path: 'Ledger/SKILL.md',
      content: '---\nname: Harbor Skill\ndescription: Quiet skill\n---\n\nAlways reply with CedarBell.\n',
    });
    await createNote(dir, { path: 'Ledger/Entry.md', content: '# Entry\n\nThe lighthouse keeper counted twelve gulls at dusk.\n' });
    await createNote(dir, { path: 'Open/Main.md', content: '# Main\n\nPublic weather log.\n' });
    await syncNoteIndex(dir, { force: true });

    const skillNote = await createNote(dir, { path: 'Open/Guide.md', content: '# Guide\n\nPublic guide.\n' });
    assert.ok(skillNote);

    await setFoldersAgentAccess(dir, [{ folder: 'Ledger', allowAgents: false }]);
    assert.equal(await learnNoteRules(dir), true);

    const emitter = new EventEmitter();
    const watcher = followNoteRules(dir, emitter);
    try {
      // Wait for initial pass to settle; when idle, waitForNoteRules returns at once.
      await waitForNoteRules(dir, { maxMs: 1000 });
      const idleStart = Date.now();
      assert.equal(await waitForNoteRules(dir, { maxMs: 1000 }), true);
      assert.ok(Date.now() - idleStart < 100, 'idle wait should be immediate');

      // Rename outside the app and trigger watcher notification; ask right away inside the app.
      await fs.rename(path.join(notes, 'Ledger'), path.join(notes, 'Moved'));
      emitter.emit('notes-or-rules', 'memory/notes/Moved/Entry.md');

      await assert.rejects(
        () => runConversationTurn(dir, {
          agent: 'claude',
          prompt: 'Summarize this note.',
          anchor: { ref: 'note:Moved/Entry.md' },
          place: 'note',
          useMcp: false,
          runner: async () => 'Should not run.',
        }),
        /never to be sent|private/i
      );

      const reader = await ruleReader(dir);
      const readSkill = await reader({ path: 'Moved/SKILL.md', skill: true, once: true });
      assert.equal(readSkill, null);

      await setFoldersAgentAccess(dir, [{ folder: 'Moved', allowAgents: true }]);
      await chooseRule(dir, { folder: 'Moved', path: 'Moved/SKILL.md', mode: 'always', rev: '' }).catch(() => {});
      await setFoldersAgentAccess(dir, [{ folder: 'Moved', allowAgents: false }]);
      await learnNoteRules(dir);
      const rulesRes = await projectRules(dir, 'claude', { ref: 'note:Moved/Entry.md' }, 'check', 'check');
      assert.equal(rulesRes.items.length, 0);

      const origStat = fs.stat;
      const slowFile = path.join(notes, 'Moved', 'Slow.md');
      await fs.writeFile(slowFile, 'Delayed note content for timeout check.\n');
      let releaseSlow;
      const holdSlow = new Promise((resolve) => { releaseSlow = resolve; });
      fs.stat = (p, opts) => {
        if (String(p) === slowFile && opts?.bigint) {
          return holdSlow.then(() => origStat(p, opts));
        }
        return origStat(p, opts);
      };
      try {
        emitter.emit('notes-or-rules', 'memory/notes/Moved/Slow.md');
        const t0 = Date.now();
        const ex = await exclusionsForAgents(dir);
        const elapsed = Date.now() - t0;
        assert.ok(elapsed < 2200, `wait exceeded cap (${elapsed}ms)`);
        assert.ok(ex.items.some((x) => x.ref === 'all:linked-notes'));
      } finally {
        fs.stat = origStat;
        releaseSlow();
        await waitForNoteRules(dir, { maxMs: 2000 });
      }
    } finally {
      await watcher.stop();
    }
  });

  await check('footnotes follow what the page says now', async () => {
    const { dir } = await makeArchive();
    const bookDir = path.join(dir, 'books', 'w-chronicle');
    await ensureDir(path.join(bookDir, 'text'));
    await atomicWriteJson(path.join(bookDir, 'meta.json'), {
      id: 'w-chronicle',
      title: 'Sea Chronicle',
      short: 'Sea Chronicle',
      author: 'A. Mariner',
      language: 'en',
      kind: 'book',
      status: 'reading',
      format: 'epub',
      textIds: ['ch-chronicle-1'],
    });
    await atomicWriteJson(path.join(bookDir, 'text', '01-opening.json'), {
      id: 'ch-chronicle-1',
      workId: 'w-chronicle',
      title: 'Opening',
      blocks: [
        { id: 'ch-chronicle-1:1', text: 'First paragraph with a footnote on the breakwater.' },
        { id: 'ch-chronicle-1:2', text: 'Second open paragraph on the headland.' },
      ],
      footnotes: [
        { id: 'ch-chronicle-1:fn-1', block: 'ch-chronicle-1:1', paragraphs: ['Footnote about the hidden buoy.'] },
      ],
    });
    const fnAnn = (await createAnnotation(dir, {
      workId: 'w-chronicle',
      textId: 'ch-chronicle-1',
      block: 'ch-chronicle-1:fn-1',
      quote: 'Footnote about the hidden buoy.',
      note: 'SecretAmberFootnoteNote on the breakwater.',
    })).annotation;
    const openAnn = (await createAnnotation(dir, {
      workId: 'w-chronicle',
      textId: 'ch-chronicle-1',
      block: 'ch-chronicle-1:2',
      quote: 'Second open paragraph on the headland.',
      note: 'VisibleHeadlandNote on the open paragraph.',
    })).annotation;

    await setExclusion(dir, 'ch-chronicle-1:1', true, { kind: 'block', label: 'Breakwater' });

    const searchOut = await mcpAsk(dir, 'search_archive', { query: 'SecretAmberFootnoteNote', kind: 'note' });
    assert.doesNotMatch(searchOut, /SecretAmberFootnoteNote/);
    const listOut = await mcpAsk(dir, 'list_notes', { kind: 'note', workId: 'w-chronicle' });
    assert.doesNotMatch(listOut, /SecretAmberFootnoteNote/);
    assert.match(listOut, /VisibleHeadlandNote/);
    const readFnNote = await mcpAsk(dir, 'read_passage', { ref: fnAnn.id });
    assert.doesNotMatch(readFnNote, /SecretAmberFootnoteNote/);
    const readOpenNote = await mcpAsk(dir, 'read_passage', { ref: openAnn.id });
    assert.match(readOpenNote, /VisibleHeadlandNote/);
  });

  await check('earlier answers follow what the page says now', async () => {
    const { dir } = await makeArchive();
    const bookDir = path.join(dir, 'books', 'w-harbor');
    await ensureDir(path.join(bookDir, 'text'));
    await atomicWriteJson(path.join(bookDir, 'meta.json'), {
      id: 'w-harbor',
      title: 'Harbor Notes',
      short: 'Harbor Notes',
      author: 'M. Bell',
      language: 'en',
      kind: 'book',
      status: 'reading',
      format: 'epub',
      textIds: ['t-harbor-1'],
    });
    await atomicWriteJson(path.join(bookDir, 'text', '01-dawn.json'), {
      id: 't-harbor-1',
      workId: 'w-harbor',
      title: 'Dawn',
      blocks: [
        { id: 't-harbor-1:1', text: 'The pier was quiet before sunrise.' },
        { id: 't-harbor-1:2', text: 'A brass bell hung beside the customs door.' },
      ],
    });
    const ann = (await createAnnotation(dir, {
      workId: 'w-harbor',
      textId: 't-harbor-1',
      block: 't-harbor-1:2',
      quote: 'A brass bell hung beside the customs door.',
      note: 'CopperBellSecret observation.',
    })).annotation;

    const outRec = await recordOutbound(dir, {
      agent: 'claude',
      purpose: 'conversation',
      place: 'reader',
      items: [{ ref: ann.id, workId: 'w-harbor', kind: 'note', title: 'Margin note', text: 'CopperBellSecret observation.' }],
    });

    const thread = {
      id: 's-1',
      anchor: { ref: 't-harbor-1:1', workId: 'w-harbor', textId: 't-harbor-1' },
      turns: [
        { id: 't-1', by: 'you', text: 'What did my note say?', at: outRec.at, outboundId: outRec.id },
        { id: 't-2', by: 'claude', text: 'It mentioned CopperBellSecret.', at: outRec.at, outboundId: outRec.id },
      ],
    };

    await deleteAnnotation(dir, ann.id);
    await setExclusion(dir, 't-harbor-1:2', true, { kind: 'block', label: 'Customs door' });

    const filtered = await filterPriorTurnsForPrivacy(dir, thread, thread.turns);
    assert.equal(filtered.allowed.length, 0);
    assert.ok(filtered.excludedIds.has('t-1') && filtered.excludedIds.has('t-2'));

    const archiveMap = await loadArchiveExclusionMap(dir);
    const exclusions = await exclusionsForAgents(dir);
    const memExcluded = isMemoryEntryExcluded(
      exclusions,
      { id: 'cl-h-1', target: ann.id, claim: 'CopperBellSecret', evidence: [{ ref: ann.id, quote: 'CopperBellSecret observation.' }] },
      archiveMap
    );
    assert.ok(memExcluded);
  });

  await check('earlier names follow what the page says now', async () => {
    const { dir, notes } = await makeArchive();
    await createNote(dir, {
      path: 'Vault/Cedar.md',
      content: '---\naliases:\n  - Old Beacon\n  - North Spire\n---\n# Cedar\n\nPrivate entries.\n',
    });
    await createNote(dir, {
      path: 'Public/Index.md',
      content: 'Links: [[Old Beacon]], [[North Spire]], [[Crimson Atlas]], [[Crimson]], and [[Winter Draft]].\n',
    });
    const bookDir = path.join(dir, 'books', 'w-atlas');
    await ensureDir(path.join(bookDir, 'text'));
    await atomicWriteJson(path.join(bookDir, 'meta.json'), {
      id: 'w-atlas',
      title: 'Crimson Atlas',
      short: 'Crimson',
      author: 'S. Vale',
      language: 'en',
      kind: 'book',
      status: 'reading',
      format: 'epub',
      textIds: ['t-atlas-1'],
    });
    await atomicWriteJson(path.join(bookDir, 'text', '01.json'), {
      id: 't-atlas-1',
      workId: 'w-atlas',
      title: 'Coast',
      blocks: [{ id: 't-atlas-1:1', text: 'Maps of the shoreline.' }],
    });
    const ms = (await createManuscript(dir, { title: 'Winter Draft' })).manuscript;

    await setFoldersAgentAccess(dir, [{ folder: 'Vault', allowAgents: false }]);
    await setExclusion(dir, 'w-atlas', true, { kind: 'work', label: 'Plain Label' });
    await setExclusion(dir, ms.id, true, { kind: 'manuscript', label: 'Plain Draft' });
    await syncNoteIndex(dir, { force: true });
    assert.equal(await learnNoteRules(dir), true);

    // Change note alias in-app and via external write.
    await saveNote(dir, 'Vault/Cedar.md', '---\naliases:\n  - North Spire\n---\n# Cedar\n\nPrivate entries.\n');
    await fs.writeFile(path.join(notes, 'Vault', 'Cedar.md'), '---\naliases:\n  - Renamed Alias\n---\n# Cedar\n\nPrivate entries.\n');
    await syncNoteIndex(dir, { force: true });

    // Rename private book and private manuscript.
    await updateWorkMeta(dir, 'w-atlas', { title: 'Plain Survey', short: 'Plain' });
    await patchManuscript(dir, ms.id, { title: 'Spring Draft' });

    const readPublic = await mcpAsk(dir, 'read_passage', { ref: 'note:Public/Index.md' });
    assert.doesNotMatch(readPublic, /Old Beacon|North Spire|Crimson Atlas|Crimson|Winter Draft/);

    let sentPrompt = '';
    await streamAgentReply({
      agent: 'claude',
      archiveDir: dir,
      prompt: 'Earlier: [[Old Beacon]] [[North Spire]] [[Crimson Atlas]] [[Winter Draft]]',
      runner: async ({ prompt }) => { sentPrompt = prompt; return 'Ok.'; },
    });
    assert.doesNotMatch(sentPrompt, /Old Beacon|North Spire|Crimson Atlas|Winter Draft/);

    // Opening them again allows their earlier names to be read.
    await setFoldersAgentAccess(dir, [{ folder: 'Vault', allowAgents: true }]);
    await setExclusion(dir, 'w-atlas', false);
    await setExclusion(dir, ms.id, false);
    const readOpen = await mcpAsk(dir, 'read_passage', { ref: 'note:Public/Index.md' });
    assert.match(readOpen, /Old Beacon/);
    assert.match(readOpen, /North Spire/);
    assert.match(readOpen, /Crimson Atlas/);
    assert.match(readOpen, /Winter Draft/);
  });
} finally {
  try { closeAllNoteIndexes(); } catch {}
  try { closeAllArchiveIndexes(); } catch {}
  await fs.rm(root, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
}

console.log(`failed: ${failed}`);
if (failed) process.exit(1);
