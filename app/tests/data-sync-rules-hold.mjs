#!/usr/bin/env node
// Two-computer settings persistence checks:
// 1. Settings closed on one computer hold when a conflict copy deletion arrives before the merged file,
//    when the deletion arrives after the merged file, when an older file returns, or when the file disappears,
//    and are written back into the shared file once settled.
// 2. Opening a folder or note on the other computer after it was closed opens it on both computers and keeps it open.
// 3. Re-closing after an opening holds even if the earlier opened file returns.
// 4. Background reconcile writes merged settings immediately while holding subsumed copies for the quiet window;
//    explicit edits in the app remove copies at once.
// 5. Unwritable app data folder degrades cleanly to the quiet window without writing inside the library.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { atomicWriteFile, atomicWriteJson } from '../server/fs-atomic.mjs';
import { startServer } from '../server/index.mjs';
import { closeNoteIndex } from '../server/notes/index-db.mjs';
import {
  isFolderAllowedForAgents,
  isNoteAllowedForAgents,
  readPrivacyDoc,
  setFolderAgentAccess,
} from '../server/notes/privacy.mjs';
import { setExclusion } from '../server/memory/privacy.mjs';
import { reconcileSyncArchive } from '../server/sync/engine.mjs';
import { settleRules } from '../server/sync/rules.mjs';
import { clearRulesCopyHold, rulesJournalPath, setRulesCopyQuietMs } from '../server/sync/rules-journal.mjs';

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

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ax-rules-hold-'));
const prevAppData = process.env.ALEXANDRIA_APP_DATA;
const appDataPc = path.join(root, 'app-data-pc');
const appDataMac = path.join(root, 'app-data-mac');

try {
  await check('rules closed on PC hold when copy deletion arrives before or after merged file, and rewrite on settle', async () => {
    const pc = path.join(root, 'two-pc');
    const mac = path.join(root, 'two-mac');
    process.env.ALEXANDRIA_APP_DATA = appDataPc;
    await ensureArchiveLayout(pc);
    await atomicWriteFile(path.join(pc, 'memory', 'notes', 'Reading', 'Sub', 'Entry.md'), '# Entry\n\nFolder note.\n', 'utf8');
    await atomicWriteFile(path.join(pc, 'memory', 'notes', 'Field', 'Single.md'), '# Single\n\nSingle note.\n', 'utf8');
    await atomicWriteFile(path.join(pc, 'memory', 'notes', 'ArchiveBox', 'D.md'), '# D\n\nBox.\n', 'utf8');
    await setFolderAgentAccess(pc, 'ArchiveBox', false);
    await fs.cp(pc, mac, { recursive: true });

    // PC closes Reading/Sub and Field/Single.md
    await setFolderAgentAccess(pc, 'Reading/Sub', false);
    await setExclusion(pc, 'note:Field/Single.md', true, { kind: 'linked-note', label: 'Field/Single.md' });
    const pBuf = await fs.readFile(path.join(pc, 'privacy', 'exclusions.json'));
    const mBuf = await fs.readFile(path.join(mac, 'privacy', 'exclusions.json'));

    // Conflict: PC's version saved as exclusions-DESKTOP-PC12345.json, Mac's older file replaces exclusions.json
    await atomicWriteFile(path.join(pc, 'privacy', 'exclusions-DESKTOP-PC12345.json'), pBuf);
    await atomicWriteFile(path.join(pc, 'privacy', 'exclusions.json'), mBuf);
    await atomicWriteFile(path.join(mac, 'privacy', 'exclusions-DESKTOP-PC12345.json'), pBuf);

    // Mac explicitly settles and removes the copy (simulating the copy deletion propagating first)
    process.env.ALEXANDRIA_APP_DATA = appDataMac;
    await settleRules(mac, { deferTrash: false });
    const mergedBuf = await fs.readFile(path.join(mac, 'privacy', 'exclusions.json'));

    // Order A: copy deletion arrives on PC BEFORE Mac's merged exclusions.json
    process.env.ALEXANDRIA_APP_DATA = appDataPc;
    await fs.rm(path.join(pc, 'privacy', 'exclusions-DESKTOP-PC12345.json'));
    assert.equal(await isFolderAllowedForAgents(pc, 'Reading/Sub'), false, 'folder stays closed on PC after copy deletion arrives first');
    assert.equal(await isNoteAllowedForAgents(pc, 'Reading/Sub/Entry.md'), false);
    assert.equal(await isNoteAllowedForAgents(pc, 'Field/Single.md'), false, 'single note stays closed on PC after copy deletion arrives first');

    // Reconcile on PC writes PC's journaled rules back into shared exclusions.json
    await reconcileSyncArchive(pc, { autoMerge: true, cleanCache: false, force: true });
    const rewritten = JSON.parse(await fs.readFile(path.join(pc, 'privacy', 'exclusions.json'), 'utf8'));
    assert.ok(rewritten.items.some((x) => x.ref === 'note-folder:Reading/Sub'), 'folder rule written back into shared file');
    assert.ok(rewritten.items.some((x) => x.ref === 'note:Field/Single.md'), 'single note rule written back into shared file');

    // Order B: merged exclusions.json arrives before copy deletion
    await atomicWriteFile(path.join(pc, 'privacy', 'exclusions-DESKTOP-PC12345.json'), pBuf);
    await atomicWriteFile(path.join(pc, 'privacy', 'exclusions.json'), mergedBuf);
    await fs.rm(path.join(pc, 'privacy', 'exclusions-DESKTOP-PC12345.json'));
    assert.equal(await isFolderAllowedForAgents(pc, 'Reading/Sub'), false, 'folder stays closed when merged arrives first');
    assert.equal(await isNoteAllowedForAgents(pc, 'Field/Single.md'), false, 'single note stays closed when merged arrives first');

    // Missing file or older file returning never opens locally closed rules
    await fs.rm(path.join(pc, 'privacy', 'exclusions.json'));
    assert.equal(await isFolderAllowedForAgents(pc, 'Reading/Sub'), false, 'missing file never opens locally closed folder');
    assert.equal(await isNoteAllowedForAgents(pc, 'Field/Single.md'), false, 'missing file never opens locally closed note');
    await reconcileSyncArchive(pc, { autoMerge: true, cleanCache: false, force: true });
    const recreated = JSON.parse(await fs.readFile(path.join(pc, 'privacy', 'exclusions.json'), 'utf8'));
    assert.ok(recreated.items.some((x) => x.ref === 'note-folder:Reading/Sub'), 'recreated shared file keeps folder rule');
  });

  await check('opening on Mac after PC closed opens on both computers and stays open; re-closing holds', async () => {
    const pc = path.join(root, 'rev-pc');
    const mac = path.join(root, 'rev-mac');
    process.env.ALEXANDRIA_APP_DATA = appDataPc;
    await ensureArchiveLayout(pc);
    await atomicWriteFile(path.join(pc, 'memory', 'notes', 'Reading', 'Sub', 'Entry.md'), '# Entry\n\nText.\n', 'utf8');
    await atomicWriteFile(path.join(pc, 'memory', 'notes', 'Field', 'Single.md'), '# Single\n\nText.\n', 'utf8');
    await setFolderAgentAccess(pc, 'Reading/Sub', false);
    await setExclusion(pc, 'note:Field/Single.md', true, { kind: 'linked-note', label: 'Field/Single.md' });
    await fs.cp(pc, mac, { recursive: true });

    // Mac explicitly opens both after PC closed them
    process.env.ALEXANDRIA_APP_DATA = appDataMac;
    await setFolderAgentAccess(mac, 'Reading/Sub', true);
    await setExclusion(mac, 'note:Field/Single.md', false);
    assert.equal(await isFolderAllowedForAgents(mac, 'Reading/Sub'), true, 'open on Mac');
    assert.equal(await isNoteAllowedForAgents(mac, 'Field/Single.md'), true, 'single note open on Mac');

    // Sync Mac's updated exclusions.json back to PC
    const macOpenedBuf = await fs.readFile(path.join(mac, 'privacy', 'exclusions.json'));
    process.env.ALEXANDRIA_APP_DATA = appDataPc;
    await atomicWriteFile(path.join(pc, 'privacy', 'exclusions.json'), macOpenedBuf);

    assert.equal(await isFolderAllowedForAgents(pc, 'Reading/Sub'), true, 'newer opening on Mac opens folder on PC');
    assert.equal(await isNoteAllowedForAgents(pc, 'Field/Single.md'), true, 'newer opening on Mac opens single note on PC');

    // Stays open across reconcile and server restart
    const srv = await startServer({ archiveDir: pc, port: 0 });
    try {
      await reconcileSyncArchive(pc, { autoMerge: true, cleanCache: false, force: true });
      assert.equal(await isFolderAllowedForAgents(pc, 'Reading/Sub'), true, 'stays open on PC after reconcile');
      assert.equal(await isNoteAllowedForAgents(pc, 'Field/Single.md'), true, 'single note stays open on PC after reconcile');
    } finally {
      await srv.close();
      closeNoteIndex(pc);
    }

    // Re-closing on PC later holds even if Mac's earlier opened file returns
    await setFolderAgentAccess(pc, 'Reading/Sub', false);
    await atomicWriteFile(path.join(pc, 'privacy', 'exclusions.json'), macOpenedBuf);
    assert.equal(await isFolderAllowedForAgents(pc, 'Reading/Sub'), false, 'older opening file never overrides newer closing');
  });

  await check('background reconcile holds subsumed settings copies for quiet window while explicit edit clears them at once', async () => {
    const dir = path.join(root, 'quiet-copy');
    process.env.ALEXANDRIA_APP_DATA = appDataPc;
    await ensureArchiveLayout(dir);
    await atomicWriteFile(path.join(dir, 'memory', 'notes', 'BoxA', 'a.md'), '# A\n', 'utf8');
    await atomicWriteFile(path.join(dir, 'memory', 'notes', 'BoxB', 'b.md'), '# B\n', 'utf8');
    await atomicWriteJson(path.join(dir, 'privacy', 'exclusions.json'), {
      version: 1,
      updated: '2026-12-20T10:00:00.000Z',
      items: [{ ref: 'note-folder:BoxA', kind: 'note-folder', label: 'BoxA', added: '2026-12-20' }],
    });
    const copyPath = path.join(dir, 'privacy', 'exclusions-DESKTOP-PC12345.json');
    await atomicWriteJson(copyPath, {
      version: 1,
      updated: '2026-12-20T11:00:00.000Z',
      items: [{ ref: 'note-folder:BoxB', kind: 'note-folder', label: 'BoxB', added: '2026-12-20' }],
    });

    setRulesCopyQuietMs(220);
    clearRulesCopyHold(dir);
    try {
      const r1 = await reconcileSyncArchive(dir, { autoMerge: true, cleanCache: false, force: true });
      assert.deepEqual(r1.conflicts, [], 'zero unresolved conflicts');
      assert.deepEqual(r1.status.incomplete, [], 'not reported as incomplete while waiting');
      const merged = await readPrivacyDoc(dir);
      assert.deepEqual(merged.items.map((x) => x.ref).sort(), ['note-folder:BoxA', 'note-folder:BoxB']);
      // Copy still present during quiet window
      const during = (await fs.readdir(path.join(dir, 'privacy'))).filter((f) => f.startsWith('exclusions'));
      assert.ok(during.includes('exclusions-DESKTOP-PC12345.json'), 'subsumed copy waits during quiet window');

      // After quiet window and second pass, copy moves to .trash
      await new Promise((r) => setTimeout(r, 260));
      await reconcileSyncArchive(dir, { autoMerge: true, cleanCache: false, force: true });
      const after = (await fs.readdir(path.join(dir, 'privacy'))).filter((f) => f.startsWith('exclusions'));
      assert.deepEqual(after, ['exclusions.json'], 'copy moves to trash after quiet window');

      // Explicit edit by person removes copy immediately without waiting for quiet window
      setRulesCopyQuietMs(60_000);
      await atomicWriteJson(copyPath, {
        version: 1,
        updated: '2026-12-20T12:00:00.000Z',
        items: [{ ref: 'note-folder:BoxB', kind: 'note-folder', label: 'BoxB', added: '2026-12-20' }],
      });
      await setFolderAgentAccess(dir, 'BoxB', true);
      const afterEdit = (await fs.readdir(path.join(dir, 'privacy'))).filter((f) => f.startsWith('exclusions'));
      assert.deepEqual(afterEdit, ['exclusions.json'], 'explicit edit clears copy immediately');
      assert.equal(await isFolderAllowedForAgents(dir, 'BoxB'), true, 'explicit opening takes effect immediately');
    } finally {
      setRulesCopyQuietMs(null);
      clearRulesCopyHold(dir);
    }
  });

  await check('unwritable app data folder degrades cleanly to quiet window without writing inside library', async () => {
    const blockingFile = path.join(root, 'app-data-blocked');
    const dir = path.join(root, 'unwritable-lib');
    await atomicWriteFile(blockingFile, 'blocked\n', 'utf8');
    process.env.ALEXANDRIA_APP_DATA = blockingFile;
    await ensureArchiveLayout(dir);
    await atomicWriteFile(path.join(dir, 'memory', 'notes', 'BoxA', 'a.md'), '# A\n', 'utf8');
    await setFolderAgentAccess(dir, 'BoxA', false);
    assert.equal(await isFolderAllowedForAgents(dir, 'BoxA'), false);

    // Journal file must not exist inside the library
    const alexFiles = await fs.readdir(path.join(dir, '.alexandria')).catch(() => []);
    assert.equal(alexFiles.some((n) => n.includes('rules-journal')), false, 'no journal inside library');
    assert.ok(rulesJournalPath(dir).startsWith(path.resolve(blockingFile)), 'journal path points into app data dir');

    // Quiet window still keeps subsumed copy on disk during the hold
    const copyPath = path.join(dir, 'privacy', 'exclusions-DESKTOP-PC99999.json');
    await atomicWriteJson(copyPath, {
      version: 1,
      updated: '2026-12-20T12:00:00.000Z',
      items: [{ ref: 'note-folder:BoxA', kind: 'note-folder', label: 'BoxA', added: '2026-12-20' }],
    });
    const res = await reconcileSyncArchive(dir, { autoMerge: true, cleanCache: false, force: true });
    assert.deepEqual(res.conflicts, []);
    const priv = (await fs.readdir(path.join(dir, 'privacy'))).filter((f) => f.startsWith('exclusions'));
    assert.ok(priv.includes('exclusions-DESKTOP-PC99999.json'), 'quiet window still protects copy when app data is unwritable');
  });
} finally {
  if (prevAppData === undefined) delete process.env.ALEXANDRIA_APP_DATA;
  else process.env.ALEXANDRIA_APP_DATA = prevAppData;
  setRulesCopyQuietMs(null);
  clearRulesCopyHold();
  await fs.rm(root, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
}

if (failed > 0) process.exit(1);
console.log('ALL PASSED');
