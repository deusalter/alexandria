#!/usr/bin/env node
// External edits and creations of individual notes update the note index incrementally
// without walking every folder on disk, while deletions and new folders still fall back
// to a full sync cleanly.
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  closeNoteIndex,
  ensureNoteIndexReady,
  queryBacklinks,
  queryNamed,
  querySearchNotes,
} from '../server/notes/index-db.mjs';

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

async function waitFor(predicate, timeoutMs = 4000) {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    if (await predicate()) return true;
    await new Promise((r) => setTimeout(r, 40));
  }
  return false;
}

const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'alex-watch-inc-'));
const notesRoot = path.join(dir, 'memory', 'notes');

try {
  await fsp.mkdir(notesRoot, { recursive: true });
  for (let f = 0; f < 12; f++) {
    const sub = path.join(notesRoot, `folder-${String(f).padStart(2, '0')}`);
    await fsp.mkdir(sub, { recursive: true });
    for (let i = 0; i < 10; i++) {
      const body = f === 0 && i === 0
        ? '# Anchor Note\n\nWaiting for [[FreshTarget]].\n'
        : `# Note ${f}-${i}\n\nBody text in folder ${f}.\n`;
      await fsp.writeFile(path.join(sub, `note-${f}-${i}.md`), body);
    }
  }

  const { db } = await ensureNoteIndexReady(dir, { force: true });
  // Let initial watcher events settle
  await new Promise((r) => setTimeout(r, 300));

  await check('external edit and creation index incrementally without walking every folder', async () => {
    const origReaddir = fsp.readdir;
    const walkedDirs = [];
    fsp.readdir = async function spyReaddir(target, ...rest) {
      const resolved = path.resolve(String(target));
      if (resolved.startsWith(path.resolve(notesRoot))) {
        walkedDirs.push(path.relative(notesRoot, resolved).replace(/\\/g, '/'));
      }
      return origReaddir.call(this, target, ...rest);
    };

    try {
      // 1. Edit an existing note externally
      await fsp.writeFile(
        path.join(notesRoot, 'folder-01', 'note-1-1.md'),
        '# Edited Outside\n\nMentions [[note-0-0]] and unique_token_alpha.\n'
      );
      const editSeen = await waitFor(() => {
        const hits = querySearchNotes(db, 'unique_token_alpha');
        return hits.some((h) => h.path === 'folder-01/note-1-1.md');
      });
      assert.ok(editSeen, 'external edit should be indexed');

      // 2. Create a brand-new note externally that resolves an existing unresolved link
      await fsp.writeFile(
        path.join(notesRoot, 'folder-02', 'FreshTarget.md'),
        '# Fresh Target\n\nArrived from another program with unique_token_beta.\n'
      );
      const createSeen = await waitFor(() => {
        const hits = querySearchNotes(db, 'unique_token_beta');
        return hits.some((h) => h.path === 'folder-02/FreshTarget.md');
      });
      assert.ok(createSeen, 'external creation should be indexed');

      const backlinks = queryBacklinks(db, 'folder-02/FreshTarget.md');
      assert.ok(
        backlinks.some((b) => b.sourcePath === 'folder-00/note-0-0.md'),
        `existing unresolved link should resolve to newly created FreshTarget (got ${JSON.stringify(backlinks)})`
      );
      const backlinksAnchor = queryBacklinks(db, 'folder-00/note-0-0.md');
      assert.ok(
        backlinksAnchor.some((b) => b.sourcePath === 'folder-01/note-1-1.md'),
        'edited note outgoing link should appear in target backlinks'
      );

      // Should NOT have walked all 12 unrelated folders
      const unrelatedWalks = walkedDirs.filter(
        (d) => d && d !== 'folder-01' && d !== 'folder-02'
      );
      assert.equal(
        unrelatedWalks.length,
        0,
        `expected no walk of unrelated folders, got: ${JSON.stringify(walkedDirs)}`
      );
    } finally {
      fsp.readdir = origReaddir;
    }
  });

  await check('external deletion and new folder fall back cleanly to full sync', async () => {
    await fsp.unlink(path.join(notesRoot, 'folder-02', 'FreshTarget.md'));
    const deleted = await waitFor(() => {
      const found = queryNamed(db, ['folder-02/FreshTarget.md']);
      return found.total === 0;
    });
    assert.ok(deleted, 'external deletion should remove file from index');

    const newFolder = path.join(notesRoot, 'folder-new');
    await fsp.mkdir(newFolder, { recursive: true });
    await fsp.writeFile(path.join(newFolder, 'Inside.md'), '# Inside New Folder\n\nunique_token_gamma\n');
    const createdFolder = await waitFor(() => {
      const hits = querySearchNotes(db, 'unique_token_gamma');
      return hits.some((h) => h.path === 'folder-new/Inside.md');
    });
    assert.ok(createdFolder, 'new external folder and note inside it should be indexed');
  });
} finally {
  await closeNoteIndex(dir);
  await fsp.rm(dir, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
}

console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
