#!/usr/bin/env node
// Incremental linked-note target & leaf cache in ArchiveIndex stays 100% identical to a full rebuild
// across additions, alias changes, ambiguity creation/resolution, and deletions.
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ArchiveIndex } from '../server/index-db.mjs';

let failed = 0;
async function check(name, fn) {
  try {
    await fn();
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`FAIL: ${name} — ${err?.stack || err}`);
  }
}

function dumpLinks(idx) {
  return idx.db
    .prepare("SELECT src_id, target_raw, kind, target_id, status FROM note_links WHERE status != 'external' ORDER BY src_id, target_raw, kind")
    .all();
}

const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'alex-link-cache-'));
const notes = path.join(dir, 'memory', 'notes');

try {
  await fsp.mkdir(path.join(notes, 'A'), { recursive: true });
  await fsp.mkdir(path.join(notes, 'B'), { recursive: true });
  await fsp.writeFile(path.join(notes, 'A', 'Source.md'), '# Source\n\nLinks: [[Target]], [[AliasName]], [[Future]], [rel](./Sibling.md).\n');
  await fsp.writeFile(path.join(notes, 'A', 'Sibling.md'), '# Sibling\n\nBeside Source.\n');
  await fsp.writeFile(path.join(notes, 'A', 'Target.md'), '---\naliases: [AliasName]\n---\n# Target\n\nFirst target.\n');

  const idx = new ArchiveIndex(dir).open();
  await idx.sync({ force: true });

  await check('incremental add resolves previously unresolved link', async () => {
    await fsp.writeFile(path.join(notes, 'B', 'Future.md'), '# Future\n\nArrived later.\n');
    await idx.sync({ dirtyPaths: new Set(['memory/notes/B/Future.md']) });
    const rows = idx.getNoteBacklinks('note:B/Future.md');
    assert.equal(rows.length, 1);
    assert.equal(rows[0].srcId, 'note:A/Source.md');
  });

  await check('duplicate stem turns resolved link ambiguous, and deletion resolves it again', async () => {
    await fsp.writeFile(path.join(notes, 'B', 'Target.md'), '# Target Duplicate\n\nSecond target.\n');
    await idx.sync({ dirtyPaths: new Set(['memory/notes/B/Target.md']) });
    let out = idx.getNoteLinks('note:A/Source.md').find((l) => l.targetRaw === 'Target');
    assert.equal(out.status, 'ambiguous');
    assert.equal(out.targetId, null);

    await fsp.unlink(path.join(notes, 'B', 'Target.md'));
    await idx.sync({ dirtyPaths: new Set(['memory/notes/B/Target.md']) });
    out = idx.getNoteLinks('note:A/Source.md').find((l) => l.targetRaw === 'Target');
    assert.equal(out.status, 'resolved');
    assert.equal(out.targetId, 'note:A/Target.md');
  });

  await check('alias edit updates link resolution incrementally', async () => {
    await fsp.writeFile(path.join(notes, 'A', 'Target.md'), '---\naliases: [NewAlias]\n---\n# Target\n\nUpdated alias.\n');
    await idx.sync({ dirtyPaths: new Set(['memory/notes/A/Target.md']) });
    const out = idx.getNoteLinks('note:A/Source.md').find((l) => l.targetRaw === 'AliasName');
    assert.equal(out.status, 'unresolved');
    assert.equal(out.targetId, null);
  });

  await check('incremental cache matches a fresh cold rebuild row-for-row', async () => {
    const incremental = dumpLinks(idx);
    idx.close();
    // Remove .alexandria cache and rebuild cold
    await fsp.rm(path.join(dir, '.alexandria'), { recursive: true, force: true });
    const fresh = new ArchiveIndex(dir).open();
    await fresh.sync({ force: true });
    const rebuilt = dumpLinks(fresh);
    fresh.close();
    assert.deepEqual(incremental, rebuilt);
  });
} finally {
  await fsp.rm(dir, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
}

console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
