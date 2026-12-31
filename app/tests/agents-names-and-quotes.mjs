#!/usr/bin/env node
// Quoted words and names in expressions and addresses follow what is open now.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { ensureArchiveLayout } from '../server/archive.mjs';
import { atomicWriteJson, ensureDir } from '../server/fs-atomic.mjs';
import { closeAllArchiveIndexes } from '../server/index-db.mjs';
import { runConversationTurn } from '../server/agents/threads.mjs';
import { createMcpDispatcher } from '../server/mcp/server.mjs';
import { previewOutbound, setExclusion } from '../server/memory/privacy.mjs';
import { closeAllNoteIndexes, syncNoteIndex } from '../server/notes/index-db.mjs';
import { setFoldersAgentAccess } from '../server/notes/privacy.mjs';
import { createNote } from '../server/notes/store.mjs';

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

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-names-quotes-'));
let seq = 0;

async function makeArchive() {
  const dir = path.join(root, `a-${++seq}`);
  await ensureArchiveLayout(dir);
  await ensureDir(path.join(dir, 'memory', 'notes'));
  return dir;
}

async function mcpAsk(dir, name, args) {
  const mcp = createMcpDispatcher({ archiveDir: dir, agent: 'claude' });
  const res = await mcp.handleMessage({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } });
  return JSON.stringify(res?.result || res);
}

try {
  await check('quoted words match the passage they belong to', async () => {
    const dir = await makeArchive();
    const bookDir = path.join(dir, 'books', 'w-tide');
    await ensureDir(path.join(bookDir, 'text'));
    await atomicWriteJson(path.join(bookDir, 'meta.json'), {
      id: 'w-tide',
      title: 'Tide Almanac',
      short: 'Tide Almanac',
      author: 'H. Reed',
      language: 'en',
      kind: 'book',
      status: 'reading',
      format: 'epub',
      textIds: ['t-tide-1'],
    });
    await atomicWriteJson(path.join(bookDir, 'text', '01-quay.json'), {
      id: 't-tide-1',
      workId: 'w-tide',
      title: 'Quay',
      blocks: [
        { id: 't-tide-1:1', text: 'The quay lay quiet beneath the winter mist.' },
        { id: 't-tide-1:2', text: 'The brass key rests beneath the third slate beside the customs door.' },
      ],
    });
    await createNote(dir, { path: 'Open/Log.md', content: '# Log\n\nMorning watch at the quay.\n' });
    await createNote(dir, { path: 'Vault/Private.md', content: '# Private\n\nThe brass key rests beneath the third slate.\n' });
    await setExclusion(dir, 't-tide-1:2', true, { kind: 'block', label: 'Paragraph 2' });
    await setFoldersAgentAccess(dir, [{ folder: 'Vault', allowAgents: false }]);
    await syncNoteIndex(dir, { force: true });

    // Open passage with its own words stays allowed.
    const openPrev = await previewOutbound(dir, {
      agent: 'claude',
      place: 'reader',
      anchor: {
        ref: 't-tide-1:1',
        workId: 'w-tide',
        textId: 't-tide-1',
        blockRefs: ['t-tide-1:1'],
        quote: 'quiet beneath the winter mist',
      },
    });
    assert.equal(openPrev.allowed, true);

    // Words from a closed paragraph under an open paragraph's address are refused.
    const mismatchedBlock = await previewOutbound(dir, {
      agent: 'claude',
      place: 'reader',
      anchor: {
        ref: 't-tide-1:1',
        workId: 'w-tide',
        textId: 't-tide-1',
        blockRefs: ['t-tide-1:1'],
        quote: 'beneath the third slate beside the',
      },
    });
    assert.equal(mismatchedBlock.allowed, false);

    await assert.rejects(
      () => runConversationTurn(dir, {
        agent: 'claude',
        prompt: 'Explain this line.',
        place: 'reader',
        anchor: {
          ref: 't-tide-1:1',
          workId: 'w-tide',
          textId: 't-tide-1',
          blockRefs: ['t-tide-1:1'],
          quote: 'beneath the third slate beside the',
        },
        useMcp: false,
        runner: async () => 'Should not run.',
      }),
      /never to be sent/i
    );

    // Words from a closed paragraph under an open note's address are also refused.
    const mismatchedNote = await previewOutbound(dir, {
      agent: 'claude',
      place: 'note',
      anchor: {
        ref: 'note:Open/Log.md',
        quote: 'beneath the third slate beside the',
      },
    });
    assert.equal(mismatchedNote.allowed, false);
  });

  await check('names in queries and expressions follow what is open', async () => {
    const dir = await makeArchive();
    await createNote(dir, { path: 'open/Lighthouse.md', content: '# Lighthouse\n\nOpen shore light.\n' });
    await createNote(dir, { path: 'quiet/Harbour.md', content: '# Harbour\n\nQuiet notes.\n' });
    await createNote(dir, { path: 'quiet/Cedar.md', content: '# Cedar\n\nQuiet wood.\n' });
    await createNote(dir, {
      path: 'open/Queries.md',
      content: [
        '# Queries',
        '',
        '```query',
        'path:(open OR quiet)',
        'file:(Lighthouse OR Cedar)',
        '```',
        '',
        '```base',
        'views:',
        '  - type: table',
        '    name: Notes on Cedar',
        '```',
        '',
        '```tasks',
        'filename includes My Cedar',
        '```',
        '',
      ].join('\n'),
    });
    await setFoldersAgentAccess(dir, [{ folder: 'quiet', allowAgents: false }]);
    await syncNoteIndex(dir, { force: true });

    const out = await mcpAsk(dir, 'read_passage', { ref: 'note:open/Queries.md' });
    assert.match(out, /Lighthouse/);
    assert.match(out, /path:\(open OR …\)/);
    assert.match(out, /file:\(Lighthouse OR …\)/);
    assert.match(out, /name: Notes on …/);
    assert.match(out, /filename includes My …/);
    assert.doesNotMatch(out, /quiet|Cedar/);
  });

  await check('embedded addresses inside web links follow what is open', async () => {
    const dir = await makeArchive();
    await createNote(dir, { path: 'open/Lighthouse.md', content: '# Lighthouse\n\nOpen light.\n' });
    await createNote(dir, { path: 'quiet/Cedar.md', content: '# Cedar\n\nQuiet entry.\n' });
    await createNote(dir, {
      path: 'open/Links.md',
      content: [
        '# Links',
        '',
        'Open web link: https://example.com/go?to=obsidian%3A%2F%2Fopen%3Fvault%3DMine%26file%3Dopen%252FLighthouse',
        'Closed bare: https://example.com/go?to=obsidian%3A%2F%2Fopen%3Fvault%3DMine%26file%3Dquiet%252FCedar.',
        'Closed double: https://example.com/go?to=obsidian%253A%252F%252Fopen%253Ffile%253DCedar',
        'Closed markdown: [Read Cedar](https://example.com/go?to=obsidian%3A%2F%2Fopen%3Ffile%3Dquiet%252FCedar)',
        'Closed label kept: [Harbour link](https://example.com/go?to=obsidian%3A%2F%2Fopen%3Ffile%3Dquiet%252FCedar)',
        '',
      ].join('\n'),
    });
    await setFoldersAgentAccess(dir, [{ folder: 'quiet', allowAgents: false }]);
    await syncNoteIndex(dir, { force: true });

    const out = await mcpAsk(dir, 'read_passage', { ref: 'note:open/Links.md' });
    assert.match(out, /open%252FLighthouse/);
    assert.match(out, /\[Harbour link\]\(…\)/);
    assert.doesNotMatch(out, /Cedar|quiet/i);
  });
} finally {
  try { closeAllNoteIndexes(); } catch {}
  try { closeAllArchiveIndexes(); } catch {}
  await fs.rm(root, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
}

console.log(`failed: ${failed}`);
if (failed) process.exit(1);
