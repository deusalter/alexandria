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
import { exclusionsForAgents } from '../server/memory/privacy.mjs';
import { agentAccess } from '../server/notes/privacy.mjs';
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

  await check('safety net restores a retired copy from trash as a conflict copy when its words vanish externally', async () => {
    const dir = path.join(root, 'safety-net');
    await ensureArchiveLayout(dir);
    const primary = path.join(dir, 'memory', 'notes', 'Reading', 'Ledger.md');
    const copy = path.join(dir, 'memory', 'notes', 'Reading', 'Ledger-DESKTOP-PC12345.md');
    const originalText = '# Ledger\n\nUnique retired sentence 42.\n';
    await atomicWriteFile(primary, originalText, 'utf8');
    await atomicWriteFile(copy, originalText, 'utf8');

    setIdenticalCopyQuietMs(50);
    try {
      await reconcileSyncArchive(dir, { autoMerge: true, cleanCache: false, force: true });
      await sleep(70);
      await reconcileSyncArchive(dir, { autoMerge: true, cleanCache: false, force: true });
      assert.equal(await exists(copy), false, 'copy retired to trash after quiet hold');
    } finally {
      setIdenticalCopyQuietMs(null);
    }

    // Simulate an external overwrite replacing Ledger.md with text lacking the retired sentence.
    await atomicWriteFile(primary, '# Ledger\n\nOther computer words only.\n', 'utf8');

    const after = await reconcileSyncArchive(dir, { autoMerge: true, cleanCache: false });
    assert.equal(after.conflicts.length, 1, 'safety net must restore the missing words as a conflict copy');
    const restoredAbs = path.join(dir, ...after.conflicts[0].otherRelPath.split('/'));
    assert.equal(await fs.readFile(restoredAbs, 'utf8'), originalText, 'restored conflict copy must match original bytes');
  });

  await check('safety net does not falsely restore when words stay in active note, kept history, or local app edit', async () => {
    // (a) Active note appended externally (all original lines still present)
    const dirA = path.join(root, 'no-false-append');
    await ensureArchiveLayout(dirA);
    const pA = path.join(dirA, 'memory', 'notes', 'Field', 'Append.md');
    const cA = path.join(dirA, 'memory', 'notes', 'Field', 'Append-DESKTOP-PC12345.md');
    const textA = '# Append\n\nOriginal kept line.\n';
    await atomicWriteFile(pA, textA, 'utf8');
    await atomicWriteFile(cA, textA, 'utf8');
    setIdenticalCopyQuietMs(50);
    try {
      await reconcileSyncArchive(dirA, { autoMerge: true, cleanCache: false, force: true });
      await sleep(70);
      await reconcileSyncArchive(dirA, { autoMerge: true, cleanCache: false, force: true });
      assert.equal(await exists(cA), false);
    } finally {
      setIdenticalCopyQuietMs(null);
    }
    await atomicWriteFile(pA, `${textA}Second line added later.\n`, 'utf8');
    const resA = await reconcileSyncArchive(dirA, { autoMerge: true, cleanCache: false, force: true });
    assert.equal(resA.conflicts.length, 0, 'appended active note keeps all lines and must not resurrect copy');

    // (b) Exact version exists in history/objects/
    const dirB = path.join(root, 'no-false-history');
    await ensureArchiveLayout(dirB);
    const pB = path.join(dirB, 'memory', 'notes', 'Field', 'Kept.md');
    const cB = path.join(dirB, 'memory', 'notes', 'Field', 'Kept-DESKTOP-PC12345.md');
    const textB = '# Kept\n\nSaved in history snapshot.\n';
    await atomicWriteFile(pB, textB, 'utf8');
    await atomicWriteFile(cB, textB, 'utf8');
    setIdenticalCopyQuietMs(50);
    try {
      await reconcileSyncArchive(dirB, { autoMerge: true, cleanCache: false, force: true });
      await sleep(70);
      await reconcileSyncArchive(dirB, { autoMerge: true, cleanCache: false, force: true });
      assert.equal(await exists(cB), false);
    } finally {
      setIdenticalCopyQuietMs(null);
    }
    const hB = sha256(textB);
    await atomicWriteFile(path.join(dirB, 'history', 'objects', hB.slice(0, 2), `${hB}.md`), textB, 'utf8');
    await atomicWriteFile(pB, '# Kept\n\nCompletely rewritten externally.\n', 'utf8');
    const resB = await reconcileSyncArchive(dirB, { autoMerge: true, cleanCache: false, force: true });
    assert.equal(resB.conflicts.length, 0, 'words present in kept history object must not resurrect copy');

    // (c) Intentional local edit via PUT /api/notes/file
    const dirC = path.join(root, 'no-false-local-edit');
    await ensureArchiveLayout(dirC);
    const pC = path.join(dirC, 'memory', 'notes', 'Field', 'Edited.md');
    const cC = path.join(dirC, 'memory', 'notes', 'Field', 'Edited-DESKTOP-PC12345.md');
    const textC = '# Edited\n\nLine I choose to remove.\n';
    await atomicWriteFile(pC, textC, 'utf8');
    await atomicWriteFile(cC, textC, 'utf8');
    setIdenticalCopyQuietMs(50);
    try {
      await reconcileSyncArchive(dirC, { autoMerge: true, cleanCache: false, force: true });
      await sleep(70);
      await reconcileSyncArchive(dirC, { autoMerge: true, cleanCache: false, force: true });
      assert.equal(await exists(cC), false);
    } finally {
      setIdenticalCopyQuietMs(null);
    }
    srv = await startServer({ archiveDir: dirC, port: 0 });
    const base = `http://${srv.host}:${srv.port}`;
    const headers = { 'X-Alexandria-Token': srv.token, 'Content-Type': 'application/json' };
    const got = await (await fetch(`${base}/api/notes/file?path=Field/Edited.md`, { headers })).json();
    const put = await fetch(`${base}/api/notes/file`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({ path: 'Field/Edited.md', content: '# Edited\n\nShortened by hand.\n', expectedRev: got.note.rev }),
    });
    assert.equal(put.status, 200);
    const resC = await reconcileSyncArchive(dirC, { autoMerge: true, cleanCache: false, force: true });
    assert.equal(resC.conflicts.length, 0, 'intentional edit through app must not resurrect retired copy');
    await srv.close();
    srv = null;
    closeNoteIndex(dirC);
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
