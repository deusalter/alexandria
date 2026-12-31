#!/usr/bin/env node
// Sync: identical duplicate copies (conflict copies and NFC/NFD or case twins) are hidden at once,
// wait across two passes and a quiet hold without folder arrivals or restarts before moving to `.trash/`,
// and are automatically restored from `.trash/` as conflict copies if their words later disappear from
// active files, conflict copies, and kept versions on this computer.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { atomicWriteFile, atomicWriteJson } from '../server/fs-atomic.mjs';
import { startServer } from '../server/index.mjs';
import { closeNoteIndex } from '../server/notes/index-db.mjs';
import { exclusionsForAgents, setExclusion } from '../server/memory/privacy.mjs';
import { agentAccess, isNoteAllowedForAgents, setFolderAgentAccess } from '../server/notes/privacy.mjs';
import { reconcileSyncArchive } from '../server/sync/engine.mjs';
import { initKnownFolders, setExternalFolderHoldMs } from '../server/sync/folder-arrival.mjs';
import {
  clearIdenticalHold,
  setIdenticalCopyQuietMs,
} from '../server/sync/identical-hold.mjs';
import { settleRules } from '../server/sync/rules.mjs';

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

const exists = (p) => fs.stat(p).then(() => true, () => false);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sha256 = (s) => crypto.createHash('sha256').update(Buffer.from(s, 'utf8')).digest('hex');

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ax-identical-hold-'));
let srv = null;

try {
  await check('mid-sync copy written before primary replacement is hidden, kept on disk, and surfaces once primary changes', async () => {
    const dir = path.join(root, 'mid-sync');
    await ensureArchiveLayout(dir);
    const primary = path.join(dir, 'memory', 'notes', 'Reading', 'Montaigne.md');
    const copy = path.join(dir, 'memory', 'notes', 'Reading', 'Montaigne-DESKTOP-PC12345.md');
    const localText = '# Montaigne\n\nLocal words written before sync.\n';
    await atomicWriteFile(primary, localText, 'utf8');
    await atomicWriteFile(copy, localText, 'utf8');

    // Backdate both files by 1 hour to simulate a sync client preserving old source timestamps.
    const oldTime = new Date(Date.now() - 3600_000);
    await fs.utimes(primary, oldTime, oldTime);
    await fs.utimes(copy, oldTime, oldTime);

    // Immediate passes must hide the identical copy from conflicts AND keep it on disk.
    const pass1 = await reconcileSyncArchive(dir, { autoMerge: true, cleanCache: false, force: true });
    assert.equal(pass1.conflicts.length, 0, 'identical copy must be hidden on pass 1');
    assert.equal(await exists(copy), true, 'identical copy must not be moved to trash on pass 1');

    const pass2 = await reconcileSyncArchive(dir, { autoMerge: true, cleanCache: false });
    assert.equal(pass2.conflicts.length, 0, 'identical copy still hidden before quiet hold elapses');
    assert.equal(await exists(copy), true, 'identical copy must stay on disk before 10-minute hold elapses');

    // Now the sync client finishes by replacing the primary file with the other computer's words.
    await atomicWriteFile(primary, '# Montaigne\n\nRemote words from laptop.\n', 'utf8');

    const pass3 = await reconcileSyncArchive(dir, { autoMerge: true, cleanCache: false });
    assert.equal(pass3.conflicts.length, 1, 'conflict must surface once primary bytes differ');
    assert.equal(pass3.conflicts[0].otherRelPath, 'memory/notes/Reading/Montaigne-DESKTOP-PC12345.md');
    assert.equal(await fs.readFile(copy, 'utf8'), localText, 'local words must remain intact in conflict copy');
  });

  await check('retiring waits for quiet hold over two passes, resets on folder arrivals and restarts, then moves to trash', async () => {
    const dir = path.join(root, 'quiet-reset');
    await ensureArchiveLayout(dir);
    const folder = path.join(dir, 'memory', 'notes', 'Field');
    const primary = path.join(folder, 'Harbor.md');
    const copy = path.join(folder, 'Harbor-DESKTOP-PC12345.md');
    const text = '# Harbor\n\nQuiet hold note.\n';
    await atomicWriteFile(primary, text, 'utf8');
    await atomicWriteFile(copy, text, 'utf8');

    setIdenticalCopyQuietMs(70);
    try {
      // Pass 1 records the identical pair.
      const p1 = await reconcileSyncArchive(dir, { autoMerge: true, cleanCache: false, force: true });
      assert.equal(p1.conflicts.length, 0);
      assert.equal(await exists(copy), true);

      // Something else arrives in the same folder -> resets the hold.
      await sleep(90);
      await atomicWriteFile(path.join(folder, 'Arrival.md'), '# Arrival\n\nNew file in folder.\n', 'utf8');
      await reconcileSyncArchive(dir, { autoMerge: true, cleanCache: false, force: true });
      assert.equal(await exists(copy), true, 'folder arrival in between must reset the hold');

      // Simulated restart clears in-memory state -> starts the hold anew.
      await sleep(90);
      clearIdenticalHold(dir);
      await reconcileSyncArchive(dir, { autoMerge: true, cleanCache: false, force: true });
      assert.equal(await exists(copy), true, 'restart must start the hold again');

      // After quiet hold elapses with nothing arriving in the folder, second pass moves copy to trash.
      await sleep(90);
      const pFinal = await reconcileSyncArchive(dir, { autoMerge: true, cleanCache: false, force: true });
      assert.equal(pFinal.conflicts.length, 0);
      assert.equal(await exists(copy), false, 'settled identical copy should move to trash on second quiet pass');
    } finally {
      setIdenticalCopyQuietMs(null);
    }
  });

  await check('identical NFC/NFD twins follow the same quiet hold when distinct on disk', async () => {
    const dir = path.join(root, 'twin-hold');
    await ensureArchiveLayout(dir);
    const folder = path.join(dir, 'memory', 'notes', 'Reading');
    const nfc = path.join(folder, 'Été.md'.normalize('NFC'));
    const nfd = path.join(folder, 'Été.md'.normalize('NFD'));
    const text = '# Été\n\nSummer twin words.\n';
    await atomicWriteFile(nfc, text, 'utf8');
    await atomicWriteFile(nfd, text, 'utf8');

    const entries = await fs.readdir(folder);
    if (entries.length >= 2) {
      setIdenticalCopyQuietMs(70);
      try {
        const p1 = await reconcileSyncArchive(dir, { autoMerge: true, cleanCache: false, force: true });
        assert.equal(p1.conflicts.length, 0, 'identical NFC/NFD twins hidden at once');
        assert.equal((await fs.readdir(folder)).length, 2, 'twin must stay on disk during quiet hold');

        await sleep(90);
        await reconcileSyncArchive(dir, { autoMerge: true, cleanCache: false, force: true });
        assert.equal((await fs.readdir(folder)).length, 1, 'settled twin moves to trash after second quiet pass');
      } finally {
        setIdenticalCopyQuietMs(null);
      }
    }
  });

  await check('safety net restores a retired copy only when replaced by an older-written sync half, matching settings', async () => {
    const dir = path.join(root, 'safety-net');
    await ensureArchiveLayout(dir);
    const primary = path.join(dir, 'memory', 'notes', 'Reading', 'Ledger.md');
    const copy = path.join(dir, 'memory', 'notes', 'Reading', 'Ledger-DESKTOP-PC12345.md');
    const originalText = '# Ledger\n\nUnique retired sentence 42.\n';
    await atomicWriteFile(primary, originalText, 'utf8');
    await atomicWriteFile(copy, originalText, 'utf8');

    const olderWritten = new Date(Date.now() - 60_000);
    await fs.utimes(primary, olderWritten, olderWritten);
    await fs.utimes(copy, olderWritten, olderWritten);

    setIdenticalCopyQuietMs(50);
    try {
      await reconcileSyncArchive(dir, { autoMerge: true, cleanCache: false, force: true });
      await sleep(70);
      await reconcileSyncArchive(dir, { autoMerge: true, cleanCache: false, force: true });
      assert.equal(await exists(copy), false, 'copy retired to trash after quiet hold');
    } finally {
      setIdenticalCopyQuietMs(null);
    }

    // Replace Ledger.md with an older-written other half of the same sync (mtime before copy first appeared).
    await atomicWriteFile(primary, '# Ledger\n\nOther computer words only.\n', 'utf8');
    const otherHalfWritten = new Date(Date.now() - 30_000);
    await fs.utimes(primary, otherHalfWritten, otherHalfWritten);

    const after = await reconcileSyncArchive(dir, { autoMerge: true, cleanCache: false });
    assert.equal(after.conflicts.length, 1, 'safety net must restore the missing words as a conflict copy');
    const restoredRel = after.conflicts[0].otherRelPath;
    const restoredAbs = path.join(dir, ...restoredRel.split('/'));
    assert.equal(await fs.readFile(restoredAbs, 'utf8'), originalText, 'restored conflict copy must match original bytes');

    // Follow-up: renaming the original in the app and then changing its folder/note setting
    // must apply the same setting to the restored copy as well (whether moved along or left at old name).
    srv = await startServer({ archiveDir: dir, port: 0 });
    try {
      const base = `http://${srv.host}:${srv.port}`;
      const headers = { 'X-Alexandria-Token': srv.token, 'Content-Type': 'application/json' };
      const mv = await fetch(`${base}/api/notes/move`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ from: 'Reading/Ledger.md', to: 'Reading/LedgerRenamed.md' }),
      });
      assert.equal(mv.status, 200);
      await setExclusion(dir, 'note:Reading/LedgerRenamed.md', true);
      const readingFiles = await fs.readdir(path.join(dir, 'memory', 'notes', 'Reading'));
      const copyOnDisk = readingFiles.find((f) => f !== 'LedgerRenamed.md');
      assert.ok(copyOnDisk, 'restored copy remains on disk beside renamed original');
      assert.equal(await isNoteAllowedForAgents(dir, 'Reading/LedgerRenamed.md'), false);
      assert.equal(await isNoteAllowedForAgents(dir, `Reading/${copyOnDisk}`), false, 'setting on renamed original must apply to restored copy');
    } finally {
      await srv.close();
      srv = null;
      closeNoteIndex(dir);
    }

    // A copy restored for a note in a closed folder stays closed immediately upon restore.
    const dirClosed = path.join(root, 'safety-net-closed');
    await ensureArchiveLayout(dirClosed);
    const pClosed = path.join(dirClosed, 'memory', 'notes', 'Box', 'Item.md');
    const cClosed = path.join(dirClosed, 'memory', 'notes', 'Box', 'Item-DESKTOP-PC12345.md');
    const closedText = '# Item\n\nClosed folder retired line.\n';
    await atomicWriteFile(pClosed, closedText, 'utf8');
    await atomicWriteFile(cClosed, closedText, 'utf8');
    await setFolderAgentAccess(dirClosed, 'Box', false);
    await fs.utimes(pClosed, olderWritten, olderWritten);
    await fs.utimes(cClosed, olderWritten, olderWritten);
    setIdenticalCopyQuietMs(50);
    try {
      await reconcileSyncArchive(dirClosed, { autoMerge: true, cleanCache: false, force: true });
      await sleep(70);
      await reconcileSyncArchive(dirClosed, { autoMerge: true, cleanCache: false, force: true });
      assert.equal(await exists(cClosed), false);
    } finally {
      setIdenticalCopyQuietMs(null);
    }
    await atomicWriteFile(pClosed, '# Item\n\nOlder half from other computer.\n', 'utf8');
    await fs.utimes(pClosed, otherHalfWritten, otherHalfWritten);
    const afterClosed = await reconcileSyncArchive(dirClosed, { autoMerge: true, cleanCache: false, force: true });
    assert.equal(afterClosed.conflicts.length, 1);
    const closedRestoredNoteRel = afterClosed.conflicts[0].otherRelPath.slice('memory/notes/'.length);
    assert.equal(await isNoteAllowedForAgents(dirClosed, closedRestoredNoteRel), false, 'restored copy keeps original setting');
  });

  await check('ordinary edits, renames, moves, deletions, setting changes, and mark updates never bring a retired copy back', async () => {
    const retirePair = async (dir, rel, copyRel, text) => {
      await ensureArchiveLayout(dir);
      const pAbs = path.join(dir, ...rel.split('/'));
      const cAbs = path.join(dir, ...copyRel.split('/'));
      await atomicWriteFile(pAbs, text, 'utf8');
      await atomicWriteFile(cAbs, text, 'utf8');
      setIdenticalCopyQuietMs(50);
      try {
        await reconcileSyncArchive(dir, { autoMerge: true, cleanCache: false, force: true });
        await sleep(70);
        await reconcileSyncArchive(dir, { autoMerge: true, cleanCache: false, force: true });
        assert.equal(await exists(cAbs), false, `copy should retire: ${copyRel}`);
      } finally {
        setIdenticalCopyQuietMs(null);
      }
      return { pAbs, cAbs };
    };

    // (a) Rename or move a note in the app -> nothing restored at old or new place
    const dirRename = path.join(root, 'ord-rename-note');
    await retirePair(dirRename, 'memory/notes/Open/Renamed.md', 'memory/notes/Open/Renamed.sync-conflict-20261229-120000-MAC01.md', '# Renamed\n\nOriginal words.\n');
    srv = await startServer({ archiveDir: dirRename, port: 0 });
    try {
      const res = await fetch(`http://${srv.host}:${srv.port}/api/notes/move`, {
        method: 'POST',
        headers: { 'X-Alexandria-Token': srv.token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from: 'Open/Renamed.md', to: 'Open/MovedName.md' }),
      });
      assert.equal(res.status, 200);
      const pass = await reconcileSyncArchive(dirRename, { autoMerge: true, cleanCache: false, force: true });
      assert.equal(pass.conflicts.length, 0, 'renaming note in app must not restore retired copy');
      const openFiles = await fs.readdir(path.join(dirRename, 'memory', 'notes', 'Open'));
      assert.deepEqual(openFiles, ['MovedName.md'], 'no stray copy left beside moved note');
    } finally {
      await srv.close();
      srv = null;
      closeNoteIndex(dirRename);
    }

    // (b) Rename its folder in the app -> old folder is not recreated and nothing restored
    const dirFolder = path.join(root, 'ord-rename-folder');
    await retirePair(dirFolder, 'memory/notes/OldFolder/Page.md', 'memory/notes/OldFolder/Page.sync-conflict-20261229-120000-MAC01.md', '# Page\n\nIn folder.\n');
    srv = await startServer({ archiveDir: dirFolder, port: 0 });
    try {
      const res = await fetch(`http://${srv.host}:${srv.port}/api/notes/move`, {
        method: 'POST',
        headers: { 'X-Alexandria-Token': srv.token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from: 'OldFolder', to: 'NewFolder' }),
      });
      assert.equal(res.status, 200);
      const pass = await reconcileSyncArchive(dirFolder, { autoMerge: true, cleanCache: false, force: true });
      assert.equal(pass.conflicts.length, 0, 'renaming folder in app must not restore retired copy');
      assert.equal(await exists(path.join(dirFolder, 'memory', 'notes', 'OldFolder')), false, 'old folder must not be recreated');
    } finally {
      await srv.close();
      srv = null;
      closeNoteIndex(dirFolder);
    }

    // (c) Edit or delete a line on the other computer (later mtime on disk) -> nothing restored
    const dirExtEdit = path.join(root, 'ord-ext-edit');
    const { pAbs: pExt } = await retirePair(
      dirExtEdit,
      'memory/notes/Open/Edit.md',
      'memory/notes/Open/Edit.sync-conflict-20261229-120000-MAC01.md',
      '# Edit\n\nKeep this.\nA line I will delete.\n'
    );
    await sleep(30);
    await atomicWriteFile(pExt, '# Edit\n\nKeep this.\n', 'utf8');
    const passExtEdit = await reconcileSyncArchive(dirExtEdit, { autoMerge: true, cleanCache: false, force: true });
    assert.equal(passExtEdit.conflicts.length, 0, 'later edit or line removal from outside must not restore retired copy');
    assert.deepEqual(await fs.readdir(path.join(dirExtEdit, 'memory', 'notes', 'Open')), ['Edit.md']);

    // (d) Delete the note on the other computer (file gone from disk) -> nothing restored
    const dirExtDel = path.join(root, 'ord-ext-del');
    const { pAbs: pDel } = await retirePair(
      dirExtDel,
      'memory/notes/Open/Gone.md',
      'memory/notes/Open/Gone.sync-conflict-20261229-120000-MAC01.md',
      '# Gone\n\nDeleted on the other computer.\n'
    );
    await fs.unlink(pDel);
    const passExtDel = await reconcileSyncArchive(dirExtDel, { autoMerge: true, cleanCache: false, force: true });
    assert.equal(passExtDel.conflicts.length, 0, 'external deletion must not restore retired copy');
    assert.deepEqual(await fs.readdir(path.join(dirExtDel, 'memory', 'notes', 'Open')), []);

    // (e) Local save via PUT /api/notes/file and setting change -> nothing restored
    const dirLocal = path.join(root, 'ord-local-edit');
    await retirePair(dirLocal, 'memory/notes/Field/Edited.md', 'memory/notes/Field/Edited-DESKTOP-PC12345.md', '# Edited\n\nLine I choose to remove.\n');
    srv = await startServer({ archiveDir: dirLocal, port: 0 });
    try {
      const base = `http://${srv.host}:${srv.port}`;
      const headers = { 'X-Alexandria-Token': srv.token, 'Content-Type': 'application/json' };
      const got = await (await fetch(`${base}/api/notes/file?path=Field/Edited.md`, { headers })).json();
      const put = await fetch(`${base}/api/notes/file`, {
        method: 'PUT',
        headers,
        body: JSON.stringify({ path: 'Field/Edited.md', content: '# Edited\n\nShortened by hand.\n', expectedRev: got.note.rev }),
      });
      assert.equal(put.status, 200);
      const resLocal = await reconcileSyncArchive(dirLocal, { autoMerge: true, cleanCache: false, force: true });
      assert.equal(resLocal.conflicts.length, 0, 'intentional edit through app must not resurrect retired copy');
    } finally {
      await srv.close();
      srv = null;
      closeNoteIndex(dirLocal);
    }

    // (f) Kept history version -> nothing restored even with older mtime
    const dirHist = path.join(root, 'ord-history');
    const textHist = '# Kept\n\nSaved in history snapshot.\n';
    const { pAbs: pHist } = await retirePair(dirHist, 'memory/notes/Field/Kept.md', 'memory/notes/Field/Kept-DESKTOP-PC12345.md', textHist);
    const hB = sha256(textHist);
    await atomicWriteFile(path.join(dirHist, 'history', 'objects', hB.slice(0, 2), `${hB}.md`), textHist, 'utf8');
    const earlierTime = new Date(Date.now() - 60_000);
    await atomicWriteFile(pHist, '# Kept\n\nDifferent words.\n', 'utf8');
    await fs.utimes(pHist, earlierTime, earlierTime);
    const resHist = await reconcileSyncArchive(dirHist, { autoMerge: true, cleanCache: false, force: true });
    assert.equal(resHist.conflicts.length, 0, 'words present in kept history object must not resurrect copy');

    // (g) Highlights / book marks (`notes/<book>.jsonl`): deleting or rewording in app or later elsewhere brings nothing back;
    //     only an older-written sync half missing a record id restores.
    const dirMarks = path.join(root, 'ord-marks-jsonl');
    const mark1 = { id: 'a-mark-1', workId: 'w-book', textId: 't-book-1', block: 't-book-1:1', quote: 'First line.', note: 'Note one.', kind: 'note', date: '2026-12-20' };
    const mark2 = { id: 'a-mark-2', workId: 'w-book', textId: 't-book-1', block: 't-book-1:2', quote: 'Second line.', note: 'Note two.', kind: 'note', date: '2026-12-20' };
    const marksText = `${JSON.stringify(mark1)}\n${JSON.stringify(mark2)}\n`;
    await retirePair(dirMarks, 'notes/w-book.jsonl', 'notes/w-book.sync-conflict-20261229-120000-MAC01.jsonl', marksText);
    srv = await startServer({ archiveDir: dirMarks, port: 0 });
    try {
      const base = `http://${srv.host}:${srv.port}`;
      const headers = { 'X-Alexandria-Token': srv.token, 'Content-Type': 'application/json' };
      const delRes = await fetch(`${base}/api/annotations/a-mark-1`, { method: 'DELETE', headers });
      assert.equal(delRes.status, 200);
      const updRes = await fetch(`${base}/api/annotations/a-mark-2`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ note: 'Reworded note two.' }),
      });
      assert.equal(updRes.status, 200);
      const passMarks = await reconcileSyncArchive(dirMarks, { autoMerge: true, cleanCache: false, force: true });
      assert.equal(passMarks.conflicts.length, 0, 'deleting and rewording highlights in app must not restore retired jsonl copy');
      assert.deepEqual(await fs.readdir(path.join(dirMarks, 'notes')), ['w-book.jsonl']);
    } finally {
      await srv.close();
      srv = null;
      closeNoteIndex(dirMarks);
    }

    // External rewording of same record id (even with earlier mtime) brings nothing back
    const dirMarksReword = path.join(root, 'ord-marks-reword-ext');
    const { pAbs: pMarksReword } = await retirePair(
      dirMarksReword,
      'notes/w-book.jsonl',
      'notes/w-book.sync-conflict-20261229-120000-MAC01.jsonl',
      marksText
    );
    const reworded2 = { ...mark2, note: 'Reworded externally.' };
    await atomicWriteFile(pMarksReword, `${JSON.stringify(mark1)}\n${JSON.stringify(reworded2)}\n`, 'utf8');
    await fs.utimes(pMarksReword, earlierTime, earlierTime);
    const passReword = await reconcileSyncArchive(dirMarksReword, { autoMerge: true, cleanCache: false, force: true });
    assert.equal(passReword.conflicts.length, 0, 'reworded record with same id must not restore retired jsonl copy');

    // Older-written sync half of notes/w-book.jsonl missing record a-mark-2 DOES restore
    const dirMarksSync = path.join(root, 'ord-marks-sync-half');
    const { pAbs: pMarksSync } = await retirePair(
      dirMarksSync,
      'notes/w-book.jsonl',
      'notes/w-book.sync-conflict-20261229-120000-MAC01.jsonl',
      marksText
    );
    await atomicWriteFile(pMarksSync, `${JSON.stringify(mark1)}\n`, 'utf8');
    await fs.utimes(pMarksSync, earlierTime, earlierTime);
    const passMarksSync = await reconcileSyncArchive(dirMarksSync, { autoMerge: true, cleanCache: false, force: true });
    assert.equal(passMarksSync.conflicts.length, 0, 'restored jsonl copy is record-merged back cleanly');
    const mergedMarks = await fs.readFile(pMarksSync, 'utf8');
    assert.ok(mergedMarks.includes('a-mark-2'), 'missing highlight record id from older sync half is recovered');
  });

  await check('settling an already-present settings copy keeps arriving subfolders waiting and skips brand-new identical settings copies', async () => {
    const dir = path.join(root, 'rules-settle');
    await ensureArchiveLayout(dir);
    await atomicWriteFile(path.join(dir, 'memory', 'notes', 'Reading', 'Base.md'), '# Base\n\nOpen.\n', 'utf8');
    await atomicWriteJson(path.join(dir, '.alexandria', 'peers', 'other-computer.json'), {
      instanceId: 'other-1',
      computer: 'other-peer-id',
      heartbeatAt: new Date().toISOString(),
    });
    const baseRules = {
      version: 1,
      updated: '2026-12-20T09:00:00.000Z',
      sharedNotesClosedOnce: true,
      items: [
        { ref: 'all:linked-notes', kind: 'all', added: '2026-12-20' },
        { ref: 'note-folder:ArchiveBox', kind: 'note-folder', label: 'ArchiveBox', added: '2026-12-20' },
        { ref: 'note-folder:Reading', kind: 'note-folder', label: 'Reading', access: 'allow', added: '2026-12-20' },
      ],
    };
    const oldCopyRules = {
      version: 1,
      updated: '2026-12-20T08:00:00.000Z',
      items: [
        ...baseRules.items,
        { ref: 'note-folder:Earlier', kind: 'note-folder', label: 'Earlier', added: '2026-12-20' },
      ],
    };
    await atomicWriteJson(path.join(dir, 'privacy', 'exclusions.json'), baseRules);
    await atomicWriteJson(path.join(dir, 'privacy', 'exclusions-DESKTOP-PC12345.json'), oldCopyRules);
    await atomicWriteJson(path.join(dir, 'archive.json'), {
      version: 1,
      settings: { count: 1, updated: '2026-12-20T09:00:00.000Z' },
    });

    setExternalFolderHoldMs(60_000);
    try {
      await initKnownFolders(dir);
      // Subfolder arrives while the old copy is already on disk.
      await atomicWriteFile(path.join(dir, 'memory', 'notes', 'Reading', 'SubLater', 'Entry.md'), '# Entry\n\nArrived.\n', 'utf8');
      let access = agentAccess(await exclusionsForAgents(dir));
      assert.equal(access('Reading/SubLater/Entry.md', { isFolder: false }).allowed, false);

      // Settling the already-present copy must NOT release Reading/SubLater early.
      const settled = await settleRules(dir);
      assert.equal(settled, true);
      access = agentAccess(await exclusionsForAgents(dir));
      assert.equal(access('Reading/SubLater/Entry.md', { isFolder: false }).allowed, false, 'settling an already-present copy must keep waiting subfolder held');

      // An older settings file arriving late from another computer must NOT release the waiting subfolder.
      await atomicWriteJson(path.join(dir, 'privacy', 'exclusions-LAPTOP-OLD12345.json'), {
        ...baseRules,
        updated: '2026-12-20T07:00:00.000Z',
        items: [
          ...baseRules.items,
          { ref: 'note-folder:OlderOther', kind: 'note-folder', label: 'OlderOther', added: '2026-12-20' },
        ],
      });
      access = agentAccess(await exclusionsForAgents(dir));
      assert.equal(access('Reading/SubLater/Entry.md', { isFolder: false }).allowed, false, 'older settings arriving late must keep waiting subfolder held');
      assert.equal(await settleRules(dir), true, 'older differing copy settles');
      access = agentAccess(await exclusionsForAgents(dir));
      assert.equal(access('Reading/SubLater/Entry.md', { isFolder: false }).allowed, false, 'settling older copy still keeps waiting subfolder held');

      // A local settings write right after an older copy arrived must ALSO keep the waiting subfolder held.
      const localSrv = await startServer({ archiveDir: dir, port: 0 });
      try {
        const localRes = await fetch(`http://${localSrv.host}:${localSrv.port}/api/notes/folder`, {
          method: 'POST',
          headers: { 'X-Alexandria-Token': localSrv.token, 'Content-Type': 'application/json' },
          body: JSON.stringify({ path: 'LocalAfterOlder' }),
        });
        assert.equal(localRes.status, 201);
        access = agentAccess(await exclusionsForAgents(dir));
        assert.equal(access('Reading/SubLater/Entry.md', { isFolder: false }).allowed, false, 'local folder write after older copy keeps waiting subfolder held');
      } finally {
        await localSrv.close();
        closeNoteIndex(dir);
      }

      // Numbered OneDrive Windows conflict copy (`-DESKTOP-XXXXXXX-3`) is recognized and settled too.
      await atomicWriteJson(path.join(dir, 'privacy', 'exclusions-DESKTOP-PC12345-3.json'), {
        ...baseRules,
        updated: '2026-12-20T07:30:00.000Z',
        items: [
          ...baseRules.items,
          { ref: 'note-folder:NumberedHost', kind: 'note-folder', label: 'NumberedHost', added: '2026-12-20' },
        ],
      });
      assert.equal(await settleRules(dir), true, 'numbered Windows host settings copy must be recognized and settled');
      assert.equal(await exists(path.join(dir, 'privacy', 'exclusions-DESKTOP-PC12345-3.json')), false);

      // A brand-new byte-identical copy of exclusions.json must NOT be trashed immediately by settleRules
      // and must NOT release the waiting subfolder either.
      const curRaw = await fs.readFile(path.join(dir, 'privacy', 'exclusions.json'), 'utf8');
      const identicalCopy = path.join(dir, 'privacy', 'exclusions-DESKTOP-PC12345.json');
      await atomicWriteFile(identicalCopy, curRaw, 'utf8');
      access = agentAccess(await exclusionsForAgents(dir));
      assert.equal(access('Reading/SubLater/Entry.md', { isFolder: false }).allowed, false, 'identical settings copy mid-sync must not release waiting subfolder');
      const settledAgain = await settleRules(dir);
      assert.equal(settledAgain, false, 'brand-new identical settings copy must not be retired mid-sync');
      assert.equal(await exists(identicalCopy), true);
    } finally {
      setExternalFolderHoldMs(null);
    }
  });
} finally {
  setIdenticalCopyQuietMs(null);
  setExternalFolderHoldMs(null);
  if (srv) await srv.close().catch(() => {});
  await fs.rm(root, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
}

console.log(`identical-hold checks failed: ${failed}`);
process.exit(failed ? 1 : 0);
