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
import { closedNames, withoutNames } from '../server/memory/closed-names.mjs';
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

  await check('open day and formatted open note allow their own words even when repeated elsewhere', async () => {
    const dir = await makeArchive();
    await ensureDir(path.join(dir, 'memory', 'yours'));
    await fs.writeFile(
      path.join(dir, 'memory', 'yours', '2026-01-05-winter-quay.md'),
      '---\nid: h-2026-01-05-1\ntitle: Winter Quay\ndate: 2026-01-05\n---\n\nA grey gull circled the stone pier before dawn.\n'
    );
    await createNote(dir, {
      path: 'Open/Formatted.md',
      content: '# Harbour\n\nThe **brass** [[Quay|old quay]] in\nwinter stood *quiet* under fog.\n',
    });
    await createNote(dir, {
      path: 'Vault/Echo.md',
      content: [
        '# Echo',
        '',
        'A grey gull circled the stone pier before dawn.',
        'The brass old quay in winter stood quiet under fog.',
        '',
      ].join('\n'),
    });
    await setFoldersAgentAccess(dir, [{ folder: 'Vault', allowAgents: false }]);
    await syncNoteIndex(dir, { force: true });

    const dayPrev = await previewOutbound(dir, {
      agent: 'claude',
      place: 'daybook',
      anchor: {
        ref: 'h-2026-01-05-1',
        quote: 'A grey gull circled the stone pier before dawn.',
      },
    });
    assert.equal(dayPrev.allowed, true, 'open day quote should pass');

    const notePrev = await previewOutbound(dir, {
      agent: 'claude',
      place: 'note',
      anchor: {
        ref: 'note:Open/Formatted.md',
        quote: 'The brass old quay in winter stood quiet under fog.',
      },
    });
    assert.equal(notePrev.allowed, true, 'formatted open note quote should pass');
  });

  await check('formatted, short, and joined quotes follow closed sources as shown on screen', async () => {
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
      ],
    });
    await createNote(dir, {
      path: 'Vault/Hidden.md',
      content: [
        '# Hidden',
        '',
        'The *silver* lantern hung beside [[Marten|the marten]] in the _very_ quiet yard.',
        'Key 4471.',
        'Nine wild geese crossed the ridge at dusk.',
        '',
      ].join('\n'),
    });
    await setFoldersAgentAccess(dir, [{ folder: 'Vault', allowAgents: false }]);
    await syncNoteIndex(dir, { force: true });

    const baseAnchor = { ref: 't-tide-1:1', workId: 'w-tide', textId: 't-tide-1', blockRefs: ['t-tide-1:1'] };
    for (const [label, quote] of [
      ['emphasis', 'The silver lantern hung beside'],
      ['aliased link', 'the marten'],
      ['underscores', 'in the very quiet yard'],
      ['short code', 'Key 4471.'],
      ['joined sentence', 'winter mist. Nine wild geese crossed the ridge'],
      ['joined paragraphs', 'The quay lay quiet beneath the winter mist.\n\nNine wild geese crossed the ridge at dusk.'],
    ]) {
      const prev = await previewOutbound(dir, {
        agent: 'claude',
        place: 'reader',
        anchor: { ...baseAnchor, quote },
      });
      assert.equal(prev.allowed, false, `${label} should be held back`);
    }
  });

  await check('broad archive rule covers manuscripts and days, and broken manuscript json does not error', async () => {
    const dir = await makeArchive();
    await createNote(dir, { path: 'Open/Note.md', content: '# Note\n\nOpen tide log for June.\n' });
    const msDir = path.join(dir, 'manuscripts', 'ms-north-sea');
    await ensureDir(msDir);
    await atomicWriteJson(path.join(msDir, 'manuscript.json'), {
      id: 'ms-north-sea',
      title: 'North Sea Draft',
      chapters: [{ n: 1, title: 'Chapter One', file: '01-chapter-one.md' }],
    });
    await fs.writeFile(
      path.join(msDir, '01-chapter-one.md'),
      '# Chapter One\n\nLantern oil smelled of cedar across the salt marsh.\n'
    );
    await ensureDir(path.join(dir, 'memory', 'yours'));
    await fs.writeFile(
      path.join(dir, 'memory', 'yours', '2026-01-06-evening-walk.md'),
      '---\nid: h-2026-01-06-1\ntitle: Evening Walk\ndate: 2026-01-06\n---\n\nSeven herons stood along the tidal flats by the sluice.\n'
    );

    await setExclusion(dir, 'all:archive', true);
    const msPrev = await previewOutbound(dir, {
      agent: 'claude',
      place: 'note',
      anchor: { quote: 'Lantern oil smelled of cedar across the salt marsh.' },
    });
    assert.equal(msPrev.allowed, false, 'manuscript quote under all:archive');

    const dayPrev = await previewOutbound(dir, {
      agent: 'claude',
      place: 'note',
      anchor: { quote: 'Seven herons stood along the tidal flats by the sluice.' },
    });
    assert.equal(dayPrev.allowed, false, 'day quote under all:archive');

    // Damaged manuscript.json on a closed manuscript must not throw a JSON error.
    const dir2 = await makeArchive();
    await createNote(dir2, { path: 'Open/Good.md', content: '# Good\n\nClear harbour morning.\n' });
    const badMsDir = path.join(dir2, 'manuscripts', 'ms-broken');
    await ensureDir(badMsDir);
    await fs.writeFile(path.join(badMsDir, 'manuscript.json'), '{ broken json');
    await fs.writeFile(path.join(badMsDir, '01-opening.md'), 'Private harbour ledger entry nine.\n');
    await setExclusion(dir2, 'ms-broken', true, { kind: 'manuscript', label: 'Broken' });

    const okPrev = await previewOutbound(dir2, {
      agent: 'claude',
      place: 'note',
      anchor: { ref: 'note:Open/Good.md', quote: 'Clear harbour morning.' },
    });
    assert.equal(okPrev.allowed, true, 'open ask succeeds despite broken private manuscript.json');

    const badMsQuote = await previewOutbound(dir2, {
      agent: 'claude',
      place: 'note',
      anchor: { ref: 'note:Open/Good.md', quote: 'Private harbour ledger entry nine.' },
    });
    assert.equal(badMsQuote.allowed, false, 'chapter markdown in broken closed manuscript still checked');
  });

  await check('long single line of web addresses stays fast', async () => {
    const dir = await makeArchive();
    await createNote(dir, { path: 'quiet/Cedar.md', content: '# Cedar\n\nQuiet wood.\n' });
    await setFoldersAgentAccess(dir, [{ folder: 'quiet', allowAgents: false }]);
    await syncNoteIndex(dir, { force: true });
    const names = await closedNames(dir);

    const chunk = 'https://example.com/archive/page/1234567890?item=harbour&ref=tide,';
    const bigLine = chunk.repeat(Math.ceil(132000 / chunk.length));
    const t0 = Date.now();
    const out1 = withoutNames(names, bigLine);
    const dt1 = Date.now() - t0;
    assert.equal(out1, bigLine);
    assert.ok(dt1 < 1000, `plain 130 KB web-address line took ${dt1}ms`);

    const bigWithEmbedded = `${bigLine}https://example.com/go?to=obsidian%3A%2F%2Fopen%3Ffile%3Dquiet%252FCedar`;
    const t1 = Date.now();
    const out2 = withoutNames(names, bigWithEmbedded);
    const dt2 = Date.now() - t1;
    assert.doesNotMatch(out2, /Cedar/i);
    assert.ok(dt2 < 1000, `130 KB web-address line with embedded address took ${dt2}ms`);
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
