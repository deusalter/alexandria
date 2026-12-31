#!/usr/bin/env node
// Verifies that chained sync copies ("copies of copies", e.g. state-Mac-Mac.json,
// exclusions-Mac-DESKTOP-PC12345.json, archive-Mac-Mac.json, notes/w-harbor-Mac-Mac.jsonl)
// unwrap back to their root filename and settle automatically, even when intermediate copies are absent.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { atomicWriteFile, atomicWriteJson } from '../server/fs-atomic.mjs';
import { readPrivacyDoc } from '../server/notes/privacy.mjs';
import { readArchiveMetaState } from '../server/sync/archive-meta.mjs';
import { reconcileSyncArchive } from '../server/sync/engine.mjs';
import { unwrapConflictFilename } from '../server/sync/names.mjs';
import { setRulesCopyQuietMs } from '../server/sync/rules-journal.mjs';

let failed = 0;
async function check(name, fn) {
  try {
    await fn();
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`FAIL: ${name} — ${String(err?.stack || err)}`);
  }
}

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ax-chained-copies-'));

try {
  await check('unwrapConflictFilename iteratively unwraps chained copies across tools and hostnames', () => {
    const stateSibs = [
      'state.json',
      'state-Elenas-MacBook-Pro-Elenas-MacBook-Pro.json',
      'state-Elenas-MacBook-Pro-Elenas-MacBook-Pro-Elenas-MacBook-Pro.json',
    ];
    assert.equal(
      unwrapConflictFilename('state-Elenas-MacBook-Pro-Elenas-MacBook-Pro.json', stateSibs, { allowAmbiguous: true })?.originalName,
      'state.json'
    );
    assert.equal(
      unwrapConflictFilename('state-Elenas-MacBook-Pro-Elenas-MacBook-Pro-Elenas-MacBook-Pro.json', stateSibs, { allowAmbiguous: true })?.originalName,
      'state.json'
    );
    assert.equal(
      unwrapConflictFilename('exclusions-Elenas-MacBook-Pro-DESKTOP-PC12345.json', ['exclusions.json'], { allowAmbiguous: true })?.originalName,
      'exclusions.json'
    );
    assert.equal(
      unwrapConflictFilename('w-harbor.sync-conflict-20261220-101500-PC-Elenas-MacBook-Pro.jsonl', ['w-harbor.jsonl'], { allowAmbiguous: true })?.originalName,
      'w-harbor.jsonl'
    );
    // Custom known host chain works only when known
    const known = new Set(['work-pc']);
    assert.equal(
      unwrapConflictFilename('state-WORK-PC-WORK-PC.json', ['state.json'], { allowAmbiguous: true, knownHosts: known })?.originalName,
      'state.json'
    );
    assert.equal(
      unwrapConflictFilename('state-WORK-PC-WORK-PC.json', ['state.json'], { allowAmbiguous: true }),
      null
    );
  });

  await check('chained copies of state.json, archive.json, folder settings, and append-only lists settle into one', async () => {
    const dir = path.join(root, 'chained');
    await ensureArchiveLayout(dir);

    // 1. Chained state.json copies (including 3-level chain with middle copy absent)
    await atomicWriteJson(path.join(dir, 'state.json'), {
      theme: 'proof',
      _rev: { theme: { seq: 10, at: 1000 } },
    });
    await atomicWriteJson(path.join(dir, 'state-Elenas-MacBook-Pro-Elenas-MacBook-Pro.json'), {
      light: 'night',
      _rev: { light: { seq: 11, at: 2000 } },
    });
    await atomicWriteJson(path.join(dir, 'state-Elenas-MacBook-Pro-Elenas-MacBook-Pro-Elenas-MacBook-Pro.json'), {
      'place.w-harbor': { textId: 't-harbor-2', blockId: 't-harbor-2:4' },
      _rev: { 'place.w-harbor': { seq: 12, at: 3000 } },
    });

    // 2. Chained archive.json copies
    await atomicWriteJson(path.join(dir, 'archive.json'), {
      version: 1,
      settings: { count: 1, updated: '2026-12-20T10:00:00.000Z' },
    });
    await atomicWriteJson(path.join(dir, 'archive-Elenas-MacBook-Pro-DESKTOP-PC12345.json'), {
      version: 1,
      settings: { count: 4, updated: '2026-12-20T12:00:00.000Z' },
    });
    const metaBefore = await readArchiveMetaState(dir);
    assert.equal(metaBefore.doc?.settings?.count, 4, 'readArchiveMetaState joins chained archive.json copy before reconcile');

    // 3. Chained folder settings copies
    await fs.mkdir(path.join(dir, 'privacy'), { recursive: true });
    await atomicWriteJson(path.join(dir, 'privacy', 'exclusions.json'), {
      version: 1,
      updated: '2026-12-20T10:00:00.000Z',
      items: [{ ref: 'note-folder:BoxA', kind: 'note-folder', label: 'BoxA', added: '2026-12-20' }],
    });
    await atomicWriteJson(path.join(dir, 'privacy', 'exclusions-Elenas-MacBook-Pro-DESKTOP-PC12345.json'), {
      version: 1,
      updated: '2026-12-20T11:00:00.000Z',
      items: [
        { ref: 'note-folder:BoxA', kind: 'note-folder', label: 'BoxA', added: '2026-12-20' },
        { ref: 'note-folder:BoxB', kind: 'note-folder', label: 'BoxB', added: '2026-12-20' },
      ],
    });
    await atomicWriteJson(path.join(dir, 'privacy', 'exclusions-Elenas-MacBook-Pro-Elenas-MacBook-Pro.json'), {
      version: 1,
      updated: '2026-12-20T12:00:00.000Z',
      items: [{ ref: 'note-folder:BoxC', kind: 'note-folder', label: 'BoxC', added: '2026-12-20' }],
    });
    // Reading rules immediately joins chained copies even before reconcile runs
    const docBefore = await readPrivacyDoc(dir);
    assert.deepEqual(
      docBefore.items.map((x) => x.ref).sort(),
      ['note-folder:BoxA', 'note-folder:BoxB', 'note-folder:BoxC']
    );

    // 4. Chained append-only JSONL copies (notes/w-harbor.jsonl)
    await atomicWriteFile(
      path.join(dir, 'notes', 'w-harbor.jsonl'),
      JSON.stringify({ id: 'a-001', workId: 'w-harbor', note: 'First mark' }) + '\n',
      'utf8'
    );
    await atomicWriteFile(
      path.join(dir, 'notes', 'w-harbor-Elenas-MacBook-Pro-Elenas-MacBook-Pro.jsonl'),
      JSON.stringify({ id: 'a-002', workId: 'w-harbor', note: 'Second mark from chain' }) + '\n',
      'utf8'
    );
    await atomicWriteFile(
      path.join(dir, 'notes', 'w-harbor-Elenas-MacBook-Pro-DESKTOP-PC12345.jsonl'),
      JSON.stringify({ id: 'a-003', workId: 'w-harbor', note: 'Third mark from mixed chain' }) + '\n',
      'utf8'
    );

    setRulesCopyQuietMs(0);
    let conflicts;
    try {
      ({ conflicts } = await reconcileSyncArchive(dir, { autoMerge: true, cleanCache: false, force: true }));
    } finally {
      setRulesCopyQuietMs(null);
    }
    assert.deepEqual(conflicts, [], 'zero unresolved conflicts for chained auto-mergeable files');

    // Verify all four root files merged cleanly and all chained copies were moved to .trash
    const mergedState = JSON.parse(await fs.readFile(path.join(dir, 'state.json'), 'utf8'));
    assert.equal(mergedState.theme, 'proof');
    assert.equal(mergedState.light, 'night');
    assert.deepEqual(mergedState['place.w-harbor'], { textId: 't-harbor-2', blockId: 't-harbor-2:4' });
    const rootFiles = (await fs.readdir(dir)).filter((f) => f.startsWith('state') || f.startsWith('archive'));
    assert.deepEqual(rootFiles.sort(), ['archive.json', 'state.json']);

    const mergedMeta = JSON.parse(await fs.readFile(path.join(dir, 'archive.json'), 'utf8'));
    assert.equal(mergedMeta.settings.count, 3, 'archive.json settles and matches the 3 merged rules');

    // Also test standalone chained archive.json copy merge keeping the larger count
    const metaOnlyDir = path.join(root, 'chained-meta-only');
    await ensureArchiveLayout(metaOnlyDir);
    await atomicWriteJson(path.join(metaOnlyDir, 'archive.json'), {
      version: 1,
      settings: { count: 1, updated: '2026-12-20T10:00:00.000Z' },
    });
    await atomicWriteJson(path.join(metaOnlyDir, 'archive-Elenas-MacBook-Pro-DESKTOP-PC12345.json'), {
      version: 1,
      settings: { count: 4, updated: '2026-12-20T12:00:00.000Z' },
    });
    const metaOnlyRes = await reconcileSyncArchive(metaOnlyDir, { autoMerge: true, cleanCache: false, force: true });
    assert.deepEqual(metaOnlyRes.conflicts, []);
    assert.equal(JSON.parse(await fs.readFile(path.join(metaOnlyDir, 'archive.json'), 'utf8')).settings.count, 4);

    const mergedRules = JSON.parse(await fs.readFile(path.join(dir, 'privacy', 'exclusions.json'), 'utf8'));
    assert.deepEqual(
      mergedRules.items.map((x) => x.ref).sort(),
      ['note-folder:BoxA', 'note-folder:BoxB', 'note-folder:BoxC']
    );
    const privFiles = (await fs.readdir(path.join(dir, 'privacy'))).filter((f) => f.startsWith('exclusions'));
    assert.deepEqual(privFiles, ['exclusions.json']);

    const jsonlLines = (await fs.readFile(path.join(dir, 'notes', 'w-harbor.jsonl'), 'utf8'))
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l).id)
      .sort();
    assert.deepEqual(jsonlLines, ['a-001', 'a-002', 'a-003']);
    const noteJsonls = (await fs.readdir(path.join(dir, 'notes'))).filter((f) => f.startsWith('w-harbor'));
    assert.deepEqual(noteJsonls, ['w-harbor.jsonl']);
  });
} finally {
  await fs.rm(root, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
}

if (failed > 0) process.exit(1);
console.log('ALL PASSED');
