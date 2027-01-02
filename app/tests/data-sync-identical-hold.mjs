#!/usr/bin/env node
// Sync: identical duplicate copies (conflict copies and NFC/NFD or case twins) are hidden at once,
// wait across two passes and a quiet hold without folder arrivals or restarts before moving to `.trash/`,
// and are automatically restored from `.trash/` as conflict copies if their words later disappear from
// active files, conflict copies, and kept versions on this computer.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { atomicWriteFile, atomicWriteJson } from '../server/fs-atomic.mjs';
import { startServer } from '../server/index.mjs';
import { trashChapterFile } from '../server/manuscripts/trash.mjs';
import { createMcpDispatcher } from '../server/mcp/server.mjs';
import { closeNoteIndex } from '../server/notes/index-db.mjs';
import { searchNotes } from '../server/notes/store.mjs';
import { searchArchive } from '../server/search.mjs';
import { exclusionsForAgents, setExclusion } from '../server/memory/privacy.mjs';
import { agentAccess, isNoteAllowedForAgents, setFolderAgentAccess } from '../server/notes/privacy.mjs';
import { reconcileSyncArchive } from '../server/sync/engine.mjs';
import { initKnownFolders, inspectRulesSig, setExternalFolderHoldMs } from '../server/sync/folder-arrival.mjs';
import {
  clearIdenticalHold,
  isWaitingIdenticalCopy,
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
let rpcSeq = 1;
async function callMcp(disp, name, args = {}) {
  const res = await disp.handleMessage({
    jsonrpc: '2.0',
    id: rpcSeq++,
    method: 'tools/call',
    params: { name, arguments: args },
  });
  return res.result;
}

const APP_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

async function callExternalConnector(archiveDir, calls) {
  const child = spawn(process.execPath, [path.join(APP_DIR, 'server', 'mcp', 'server.mjs'), '--external', '--archive', archiveDir], {
    cwd: APP_DIR,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let buf = '';
  const pending = new Map();
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    buf += chunk;
    for (;;) {
      const nl = buf.indexOf('\n');
      if (nl === -1) break;
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line) continue;
      let msg;
      try { msg = JSON.parse(line); } catch { continue; }
      if (msg && Object.prototype.hasOwnProperty.call(msg, 'id') && pending.has(msg.id)) {
        const resolve = pending.get(msg.id);
        pending.delete(msg.id);
        resolve(msg);
      }
    }
  });
  const send = (id, method, params = {}) =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`connector timeout on ${method}`));
      }, 15_000);
      pending.set(id, (msg) => {
        clearTimeout(timer);
        resolve(msg);
      });
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    });
  try {
    await send(1, 'initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
    const results = [];
    let seq = 2;
    for (const { name, args } of calls) {
      const reply = await send(seq++, 'tools/call', { name, arguments: args || {} });
      results.push(reply.result);
    }
    return results;
  } finally {
    child.stdin.end();
    child.kill();
    await new Promise((r) => child.once('exit', r));
  }
}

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

    // (c) External edit or present-time half with fresh timestamp:
    //     - Appending new words brings nothing back.
    //     - Deleting/rewording a line (or a late second half stamped with the present time) counts as
    //       the newer version and brings nothing back; the older words remain in `.trash/`.
    //     - A late half stamped OLDER than when the copy first appeared still restores side by side
    //       and stays closed in settings until settled.
    const dirExtAppend = path.join(root, 'ord-ext-append');
    const { pAbs: pAppend } = await retirePair(
      dirExtAppend,
      'memory/notes/Open/Append.md',
      'memory/notes/Open/Append.sync-conflict-20261229-120000-MAC01.md',
      '# Append\n\nKeep this line.\n'
    );
    await sleep(30);
    await atomicWriteFile(pAppend, '# Append\n\nKeep this line.\nAdded on the other computer.\n', 'utf8');
    const passExtAppend = await reconcileSyncArchive(dirExtAppend, { autoMerge: true, cleanCache: false, force: true });
    assert.equal(passExtAppend.conflicts.length, 0, 'external append containing all lines must not restore retired copy');
    assert.deepEqual(await fs.readdir(path.join(dirExtAppend, 'memory', 'notes', 'Open')), ['Append.md']);

    const dirExtSplitNow = path.join(root, 'ord-ext-split-now');
    const olderSplitText = '# SplitNow\n\nKeep this.\nOlder half sentence preserved.\n';
    const { pAbs: pSplitNow } = await retirePair(
      dirExtSplitNow,
      'memory/notes/Open/SplitNow.md',
      'memory/notes/Open/SplitNow.sync-conflict-20261229-120000-MAC01.md',
      olderSplitText
    );
    await setFolderAgentAccess(dirExtSplitNow, 'Open', true);
    await sleep(30);
    // Present-time replacement (indistinguishable from an ordinary external edit): counts as newer, older words stay in .trash/.
    const newerSplitText = '# SplitNow\n\nKeep this.\nDifferent half with present clock.\n';
    await atomicWriteFile(pSplitNow, newerSplitText, 'utf8');
    const passSplitNow = await reconcileSyncArchive(dirExtSplitNow, { autoMerge: true, cleanCache: false, force: true });
    assert.equal(passSplitNow.conflicts.length, 0, 'present-time replacement must not restore retired copy as conflict');
    assert.deepEqual(await fs.readdir(path.join(dirExtSplitNow, 'memory', 'notes', 'Open')), ['SplitNow.md']);
    assert.equal(await fs.readFile(pSplitNow, 'utf8'), newerSplitText, 'present-time replacement stays as the newer version');
    const trashFilesNow = await fs.readdir(path.join(dirExtSplitNow, '.trash'), { recursive: true });
    const retiredInTrashNow = trashFilesNow.find((f) => String(f).includes('SplitNow.sync-conflict-'));
    assert.ok(retiredInTrashNow, 'older retired copy remains in .trash/');
    assert.equal(
      await fs.readFile(path.join(dirExtSplitNow, '.trash', retiredInTrashNow), 'utf8'),
      olderSplitText,
      'older words remain intact in .trash/'
    );

    // Older-written late half still restores side by side and stays closed in settings until settled.
    const dirExtSplitOld = path.join(root, 'ord-ext-split-old');
    const { pAbs: pSplitOld } = await retirePair(
      dirExtSplitOld,
      'memory/notes/Open/SplitOld.md',
      'memory/notes/Open/SplitOld.sync-conflict-20261229-120000-MAC01.md',
      olderSplitText
    );
    await setFolderAgentAccess(dirExtSplitOld, 'Open', true);
    await sleep(30);
    const oldHalfTime = new Date(Date.now() - 60_000);
    await atomicWriteFile(pSplitOld, '# SplitOld\n\nKeep this.\nOlder other half.\n', 'utf8');
    await fs.utimes(pSplitOld, oldHalfTime, oldHalfTime);
    const passSplitOld = await reconcileSyncArchive(dirExtSplitOld, { autoMerge: true, cleanCache: false, force: true });
    assert.equal(passSplitOld.conflicts.length, 1, 'older-written late half missing words must restore side by side');
    const splitRestoredRel = passSplitOld.conflicts[0].otherRelPath;
    const splitRestoredAbs = path.join(dirExtSplitOld, ...splitRestoredRel.split('/'));
    assert.match(await fs.readFile(splitRestoredAbs, 'utf8'), /Older half sentence preserved/, 'older words stay side by side');
    const splitNoteRel = splitRestoredRel.slice('memory/notes/'.length);
    assert.equal(await isNoteAllowedForAgents(dirExtSplitOld, splitNoteRel), false, 'restored copy stays closed in settings until settled');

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

    // Later external deletion of a record in notes/w-book.jsonl (present mtime) brings nothing back
    const dirMarksDelExt = path.join(root, 'ord-marks-del-ext');
    const { pAbs: pMarksDelExt } = await retirePair(
      dirMarksDelExt,
      'notes/w-book.jsonl',
      'notes/w-book.sync-conflict-20261229-120000-MAC01.jsonl',
      marksText
    );
    await sleep(30);
    await atomicWriteFile(pMarksDelExt, `${JSON.stringify(mark1)}\n`, 'utf8');
    const passMarksDelExt = await reconcileSyncArchive(dirMarksDelExt, { autoMerge: true, cleanCache: false, force: true });
    assert.equal(passMarksDelExt.conflicts.length, 0, 'later external jsonl deletion must not create conflict');
    assert.equal((await fs.readFile(pMarksDelExt, 'utf8')).includes('a-mark-2'), false, 'deleted highlight stays deleted on later external edit');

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
      // and must NOT change inspectRulesSig or release the waiting subfolder even when exclusions.json has a newer updated timestamp.
      const sigBeforeIdentical = await inspectRulesSig(dir);
      const curRaw = await fs.readFile(path.join(dir, 'privacy', 'exclusions.json'), 'utf8');
      const identicalCopy = path.join(dir, 'privacy', 'exclusions-DESKTOP-PC12345.json');
      await atomicWriteFile(identicalCopy, curRaw, 'utf8');
      const sigAfterIdentical = await inspectRulesSig(dir);
      assert.equal(sigAfterIdentical.sig, sigBeforeIdentical.sig, 'identical settings copy mid-sync must not change inspectRulesSig');
      access = agentAccess(await exclusionsForAgents(dir));
      assert.equal(access('Reading/SubLater/Entry.md', { isFolder: false }).allowed, false, 'identical settings copy mid-sync must not release waiting subfolder');
      const settledAgain = await settleRules(dir);
      assert.equal(settledAgain, false, 'brand-new identical settings copy must not be retired mid-sync');
      assert.equal(await exists(identicalCopy), true);
    } finally {
      setExternalFolderHoldMs(null);
    }
  });

  await check('waiting identical copy stays hidden from search and tools, and moves to trash with its note', async () => {
    const dir = path.join(root, 'waiting-trash-note');
    await ensureArchiveLayout(dir);
    setIdenticalCopyQuietMs(null); // default 10-minute hold

    const uniqueWord = 'heliotropequasar';
    const noteBody = `# Field Note\n\nDistinctive marker ${uniqueWord} inside the note.\n`;
    const primary = path.join(dir, 'memory', 'notes', 'Open', 'Note.md');
    const copy = path.join(dir, 'memory', 'notes', 'Open', 'Note.sync-conflict-20260101-120000-ABCDEFG.md');
    await atomicWriteFile(primary, noteBody, 'utf8');
    await atomicWriteFile(copy, noteBody, 'utf8');
    await setFolderAgentAccess(dir, 'Open', true);

    const localSrv = await startServer({ archiveDir: dir, port: 0 });
    try {
      const headers = { 'X-Alexandria-Token': localSrv.token, 'Content-Type': 'application/json' };
      const statusRes = await fetch(`http://${localSrv.host}:${localSrv.port}/api/sync/status`, { headers });
      assert.equal(statusRes.status, 200);
      const statusData = await statusRes.json();
      assert.equal(statusData.conflictsCount, 0, 'waiting identical copy is hidden from conflicts');
      assert.equal(await exists(copy), true, 'copy stays on disk during wait');

      // While waiting: search and connector tools see only the primary note, never the waiting copy.
      const disp = createMcpDispatcher({ archiveDir: dir, agent: 'claude' });
      try {
        const listBefore = await callMcp(disp, 'list_notes', { folder: 'Open' });
        const listBeforeText = listBefore.content.map((c) => c.text).join('\n');
        assert.ok(listBeforeText.includes('note:Open/Note.md'), 'primary note is listed');
        assert.ok(!listBeforeText.includes('sync-conflict'), 'waiting copy is not listed');

        const readCopy = await callMcp(disp, 'read_passage', {
          ref: 'note:Open/Note.sync-conflict-20260101-120000-ABCDEFG.md',
        });
        assert.equal(readCopy.isError, true, 'direct read of waiting copy returns not found');

        const noteSearchBefore = await searchNotes(dir, uniqueWord);
        assert.equal(noteSearchBefore.results.length, 1, 'notes search finds only the primary note');
        assert.equal(noteSearchBefore.results[0].path, 'Open/Note.md');

        const archiveSearchBefore = await searchArchive(dir, { q: uniqueWord });
        assert.ok(
          archiveSearchBefore.hits.every((h) => !String(h.relPath || h.id || '').includes('sync-conflict')),
          'archive search does not include waiting copy'
        );

        // Trash the note within the wait: waiting identical copy must go to .trash/ too.
        const trashRes = await fetch(`http://${localSrv.host}:${localSrv.port}/api/notes/trash`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ path: 'Open/Note.md' }),
        });
        assert.equal(trashRes.status, 200);
        assert.equal(await exists(primary), false, 'primary note moved to trash');
        assert.equal(await exists(copy), false, 'waiting identical copy moved away with its note');

        const listAfter = await callMcp(disp, 'list_notes', { folder: 'Open' });
        const listAfterText = listAfter.content.map((c) => c.text).join('\n');
        assert.ok(!listAfterText.includes(uniqueWord), 'list_notes returns no trashed words');
        assert.ok(!listAfterText.includes('sync-conflict'), 'list_notes returns no waiting copy');

        const searchAfter = await callMcp(disp, 'search_archive', { query: uniqueWord });
        const searchAfterText = searchAfter.content.map((c) => c.text).join('\n');
        assert.ok(!searchAfterText.includes(uniqueWord), 'search_archive returns no trashed words');

        const noteSearchAfter = await searchNotes(dir, uniqueWord, { sync: true });
        assert.equal(noteSearchAfter.results.length, 0, 'notes search finds nothing after trashing');

        const archiveSearchAfter = await searchArchive(dir, { q: uniqueWord });
        assert.equal(archiveSearchAfter.hits.length, 0, 'archive search finds nothing after trashing');

        // Further sync passes keep returning zero conflicts and nothing reappears.
        setIdenticalCopyQuietMs(20);
        await sleep(30);
        const afterWait = await reconcileSyncArchive(dir, { autoMerge: true, cleanCache: false, force: true });
        assert.equal(afterWait.conflicts.length, 0);
        assert.equal(await exists(copy), false);
      } finally {
        await disp.close?.();
      }
    } finally {
      setIdenticalCopyQuietMs(null);
      await localSrv.close();
      closeNoteIndex(dir);
    }
  });

  await check('trashing a note before sync scans moves an identical copy away, while keeping a differing copy', async () => {
    const dir = path.join(root, 'trash-before-scan');
    await ensureArchiveLayout(dir);
    setIdenticalCopyQuietMs(null);

    const primary = path.join(dir, 'memory', 'notes', 'Open', 'Draft.md');
    const sameCopy = path.join(dir, 'memory', 'notes', 'Open', 'Draft.sync-conflict-20260101-120000-SAME111.md');
    const diffCopy = path.join(dir, 'memory', 'notes', 'Open', 'Draft.sync-conflict-20260101-120001-DIFF222.md');
    await atomicWriteFile(primary, '# Draft\n\nSame words.\n', 'utf8');
    await atomicWriteFile(sameCopy, '# Draft\n\nSame words.\n', 'utf8');
    await atomicWriteFile(diffCopy, '# Draft\n\nDifferent words written elsewhere.\n', 'utf8');

    const localSrv = await startServer({ archiveDir: dir, port: 0 });
    try {
      const headers = { 'X-Alexandria-Token': localSrv.token, 'Content-Type': 'application/json' };
      const trashRes = await fetch(`http://${localSrv.host}:${localSrv.port}/api/notes/trash`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ path: 'Open/Draft.md' }),
      });
      assert.equal(trashRes.status, 200);
      assert.equal(await exists(primary), false);
      assert.equal(await exists(sameCopy), false, 'identical sibling copy moves to trash even before sync scan');
      assert.equal(await exists(diffCopy), true, 'differing copy is kept so distinct words are not lost');
    } finally {
      await localSrv.close();
      closeNoteIndex(dir);
    }
  });

  await check('external removal of a note during the wait hides and retires its unchanged waiting copy, but keeps a changed copy', async () => {
    const dir = path.join(root, 'external-removal-wait');
    await ensureArchiveLayout(dir);
    setIdenticalCopyQuietMs(null);

    const wordA = 'ceruleanhalcyon';
    const wordB = 'vermilionibis';
    const primaryA = path.join(dir, 'memory', 'notes', 'Open', 'Gone.md');
    const copyA = path.join(dir, 'memory', 'notes', 'Open', 'Gone.sync-conflict-20260101-120000-AAAAAAA.md');
    const primaryB = path.join(dir, 'memory', 'notes', 'Open', 'EditedCopy.md');
    const copyB = path.join(dir, 'memory', 'notes', 'Open', 'EditedCopy.sync-conflict-20260101-120000-BBBBBBB.md');
    await atomicWriteFile(primaryA, `# Gone\n\nWords ${wordA}.\n`, 'utf8');
    await atomicWriteFile(copyA, `# Gone\n\nWords ${wordA}.\n`, 'utf8');
    await atomicWriteFile(primaryB, `# EditedCopy\n\nWords ${wordB}.\n`, 'utf8');
    await atomicWriteFile(copyB, `# EditedCopy\n\nWords ${wordB}.\n`, 'utf8');
    await setFolderAgentAccess(dir, 'Open', true);

    // Pass 1 records both pairs as waiting.
    const pass1 = await reconcileSyncArchive(dir, { autoMerge: true, cleanCache: false, force: true });
    assert.equal(pass1.conflicts.length, 0);
    assert.equal(await exists(copyA), true);
    assert.equal(await exists(copyB), true);

    // Simulate the other computer deleting both originals during the wait, while copyB gains new words.
    await fs.unlink(primaryA);
    await fs.unlink(primaryB);
    await atomicWriteFile(copyB, `# EditedCopy\n\nWords ${wordB} plus new words.\n`, 'utf8');

    // Even BEFORE the next sync pass (and from a fresh dispatcher), copyA stays hidden everywhere.
    const disp = createMcpDispatcher({ archiveDir: dir, agent: 'claude' });
    try {
      const listBefore = await callMcp(disp, 'list_notes', { folder: 'Open' });
      const listBeforeText = listBefore.content.map((c) => c.text).join('\n');
      assert.ok(!listBeforeText.includes(wordA), 'orphaned unchanged waiting copy is hidden from list_notes before sync pass');
      const readOrphan = await callMcp(disp, 'read_passage', {
        ref: 'note:Open/Gone.sync-conflict-20260101-120000-AAAAAAA.md',
      });
      assert.equal(readOrphan.isError, true, 'orphaned unchanged waiting copy is hidden from read_passage before sync pass');
      const searchBefore = await callMcp(disp, 'search_archive', { query: wordA });
      assert.ok(!searchBefore.content.map((c) => c.text).join('\n').includes(wordA), 'orphaned waiting copy hidden from search_archive');

      // A separate connector process sees the exact same waiting state and hides the orphaned copy too.
      const [extList, extSearch, extRead] = await callExternalConnector(dir, [
        { name: 'list_notes', args: { folder: 'Open' } },
        { name: 'search_archive', args: { query: wordA } },
        { name: 'read_passage', args: { ref: 'note:Open/Gone.sync-conflict-20260101-120000-AAAAAAA.md' } },
      ]);
      assert.ok(!extList.content.map((c) => c.text).join('\n').includes(wordA), 'separate connector list_notes hides orphaned waiting copy');
      assert.ok(!extSearch.content.map((c) => c.text).join('\n').includes(wordA), 'separate connector search_archive hides orphaned waiting copy');
      assert.equal(extRead.isError, true, 'separate connector read_passage hides orphaned waiting copy');

      const noteSearchBefore = await searchNotes(dir, wordA, { sync: true });
      assert.equal(noteSearchBefore.results.length, 0, 'orphaned waiting copy hidden from notes search');
      const archiveSearchBefore = await searchArchive(dir, { q: wordA });
      assert.equal(archiveSearchBefore.hits.length, 0, 'orphaned waiting copy hidden from archive search');

      // Next sync pass retires unchanged copyA to .trash/ while keeping modified copyB.
      const pass2 = await reconcileSyncArchive(dir, { autoMerge: true, cleanCache: false, force: true });
      assert.equal(pass2.conflicts.length, 0);
      assert.equal(await exists(copyA), false, 'unchanged orphaned waiting copy is retired to .trash/');
      assert.equal(await exists(copyB), true, 'modified copy is preserved on disk');
    } finally {
      await disp.close?.();
      closeNoteIndex(dir);
    }
  });

  await check('trashing a chapter during the wait moves its waiting identical copy to trash too', async () => {
    const dir = path.join(root, 'trash-chapter-wait');
    await ensureArchiveLayout(dir);
    setIdenticalCopyQuietMs(null);

    const chPrimary = path.join(dir, 'manuscripts', 'ms-novel', '01-opening.md');
    const chCopy = path.join(dir, 'manuscripts', 'ms-novel', '01-opening.sync-conflict-20260101-120000-CH11111.md');
    await atomicWriteFile(chPrimary, '# Opening\n\nChapter words.\n', 'utf8');
    await atomicWriteFile(chCopy, '# Opening\n\nChapter words.\n', 'utf8');
    await reconcileSyncArchive(dir, { autoMerge: true, cleanCache: false, force: true });
    assert.equal(await exists(chCopy), true);

    await trashChapterFile(dir, 'ms-novel', '01-opening.md');
    assert.equal(await exists(chPrimary), false);
    assert.equal(await exists(chCopy), false, 'waiting identical chapter copy moved to .trash/ with chapter');
  });

  await check('renaming a note away outside and putting an older note in its place does not restore a duplicate', async () => {
    const dir = path.join(root, 'external-rename-older-swap');
    await ensureArchiveLayout(dir);
    setIdenticalCopyQuietMs(30);

    const primary = path.join(dir, 'memory', 'notes', 'Open', 'Original.md');
    const copy = path.join(dir, 'memory', 'notes', 'Open', 'Original.sync-conflict-20260101-120000-SWAP111.md');
    const moved = path.join(dir, 'memory', 'notes', 'Open', 'MovedAway.md');
    const originalText = '# Original\n\nWords that moved away cleanly.\n';
    await atomicWriteFile(primary, originalText, 'utf8');
    await atomicWriteFile(copy, originalText, 'utf8');
    const oldTime = new Date(Date.now() - 60_000);
    await fs.utimes(primary, oldTime, oldTime);
    await fs.utimes(copy, oldTime, oldTime);

    await reconcileSyncArchive(dir, { autoMerge: true, cleanCache: false, force: true });
    await sleep(45);
    await reconcileSyncArchive(dir, { autoMerge: true, cleanCache: false, force: true });
    assert.equal(await exists(copy), false, 'copy retired to .trash/');

    // Outside the app: rename Original.md -> MovedAway.md, and place an older unrelated note at Original.md.
    await fs.rename(primary, moved);
    await atomicWriteFile(primary, '# Unrelated Older Note\n\nCompletely different older text.\n', 'utf8');
    const olderStill = new Date(Date.now() - 120_000);
    await fs.utimes(primary, olderStill, olderStill);

    const afterSwap = await reconcileSyncArchive(dir, { autoMerge: true, cleanCache: false, force: true });
    assert.equal(afterSwap.conflicts.length, 0, 'no duplicate conflict restored beside the swapped note');
    const openEntries = await fs.readdir(path.join(dir, 'memory', 'notes', 'Open'));
    assert.deepEqual(openEntries.sort(), ['MovedAway.md', 'Original.md']);
    assert.equal(await fs.readFile(moved, 'utf8'), originalText);
    setIdenticalCopyQuietMs(null);
  });

  await check('ordinary external edits to a note, a day, and a chapter bring nothing back whether the app is not running or running', async () => {
    // --- App NOT running: note, day entry, and chapter ---
    const offlineCases = [
      {
        label: 'note',
        dir: path.join(root, 'ext-offline-note'),
        rel: 'memory/notes/Open/Plan.md',
        copyRel: 'memory/notes/Open/Plan.sync-conflict-20261229-120000-MAC01.md',
        before: '# Plan\n\nFix teh typo here.\nRemove this obsolete line.\n',
        after: '# Plan\n\nFix the typo here.\n',
      },
      {
        label: 'day',
        dir: path.join(root, 'ext-offline-day'),
        rel: 'memory/yours/2026-12-28-journal.md',
        copyRel: 'memory/yours/2026-12-28-journal.sync-conflict-20261229-120000-MAC01.md',
        before: '---\nid: h-2026-12-28\ndate: 2026-12-28\ntitle: 2026-12-28\nkind: journal\n---\n\nWalked by teh pier.\nLine deleted on other computer.\n',
        after: '---\nid: h-2026-12-28\ndate: 2026-12-28\ntitle: 2026-12-28\nkind: journal\n---\n\nWalked by the pier.\n',
      },
      {
        label: 'chapter',
        dir: path.join(root, 'ext-offline-chapter'),
        rel: 'manuscripts/ms-novel/01-opening.md',
        copyRel: 'manuscripts/ms-novel/01-opening.sync-conflict-20261229-120000-MAC01.md',
        before: '# Opening\n\nFirst draft sentnce.\nCut paragraph from chapter.\n',
        after: '# Opening\n\nFirst draft sentence.\n',
      },
    ];

    for (const c of offlineCases) {
      await ensureArchiveLayout(c.dir);
      const pAbs = path.join(c.dir, ...c.rel.split('/'));
      const cAbs = path.join(c.dir, ...c.copyRel.split('/'));
      await atomicWriteFile(pAbs, c.before, 'utf8');
      await atomicWriteFile(cAbs, c.before, 'utf8');
      setIdenticalCopyQuietMs(50);
      try {
        await reconcileSyncArchive(c.dir, { autoMerge: true, cleanCache: false, force: true });
        await sleep(70);
        await reconcileSyncArchive(c.dir, { autoMerge: true, cleanCache: false, force: true });
        assert.equal(await exists(cAbs), false, `${c.label} (offline): identical copy retired to .trash/`);
      } finally {
        setIdenticalCopyQuietMs(null);
      }
      await sleep(30);
      await atomicWriteFile(pAbs, c.after, 'utf8');
      const pass = await reconcileSyncArchive(c.dir, { autoMerge: true, cleanCache: false, force: true });
      assert.equal(pass.conflicts.length, 0, `${c.label} (offline): external edit must not bring retired copy back`);
      const folderAbs = path.dirname(pAbs);
      assert.deepEqual(
        (await fs.readdir(folderAbs)).filter((f) => !f.startsWith('.') && f.endsWith('.md')),
        [path.basename(pAbs)],
        `${c.label} (offline): no conflict copy restored beside original`
      );
      assert.equal(await fs.readFile(pAbs, 'utf8'), c.after, `${c.label} (offline): edited words preserved`);
    }

    // Older-written late half for a day and a chapter still restores side by side.
    for (const c of [
      {
        label: 'day',
        dir: path.join(root, 'ext-older-day'),
        rel: 'memory/yours/2026-12-27-journal.md',
        copyRel: 'memory/yours/2026-12-27-journal.sync-conflict-20261229-120000-MAC01.md',
        before: '---\nid: h-2026-12-27\ndate: 2026-12-27\ntitle: 2026-12-27\nkind: journal\n---\n\nWords from laptop half.\n',
        olderHalf: '---\nid: h-2026-12-27\ndate: 2026-12-27\ntitle: 2026-12-27\nkind: journal\n---\n\nWords from desktop half.\n',
      },
      {
        label: 'chapter',
        dir: path.join(root, 'ext-older-chapter'),
        rel: 'manuscripts/ms-novel/02-harbor.md',
        copyRel: 'manuscripts/ms-novel/02-harbor.sync-conflict-20261229-120000-MAC01.md',
        before: '# Harbor\n\nLaptop paragraph to preserve.\n',
        olderHalf: '# Harbor\n\nDesktop paragraph arriving late.\n',
      },
    ]) {
      await ensureArchiveLayout(c.dir);
      const pAbs = path.join(c.dir, ...c.rel.split('/'));
      const cAbs = path.join(c.dir, ...c.copyRel.split('/'));
      await atomicWriteFile(pAbs, c.before, 'utf8');
      await atomicWriteFile(cAbs, c.before, 'utf8');
      setIdenticalCopyQuietMs(50);
      try {
        await reconcileSyncArchive(c.dir, { autoMerge: true, cleanCache: false, force: true });
        await sleep(70);
        await reconcileSyncArchive(c.dir, { autoMerge: true, cleanCache: false, force: true });
        assert.equal(await exists(cAbs), false, `${c.label} (older half): identical copy retired`);
      } finally {
        setIdenticalCopyQuietMs(null);
      }
      const olderTime = new Date(Date.now() - 60_000);
      await atomicWriteFile(pAbs, c.olderHalf, 'utf8');
      await fs.utimes(pAbs, olderTime, olderTime);
      const pass = await reconcileSyncArchive(c.dir, { autoMerge: true, cleanCache: false, force: true });
      assert.equal(pass.conflicts.length, 1, `${c.label} (older half): late older half must restore side by side`);
      const restoredAbs = path.join(c.dir, ...pass.conflicts[0].otherRelPath.split('/'));
      assert.equal(await fs.readFile(restoredAbs, 'utf8'), c.before, `${c.label} (older half): retired words recovered`);
    }

    // --- App RUNNING: note (saved in app before), day entry (saved in app before), and chapter (saved in app before) ---
    const dirLive = path.join(root, 'ext-running-all');
    await ensureArchiveLayout(dirLive);
    // Seed a note and a day entry on disk, then edit both in the running app before the sync copies arrive.
    const noteRel = 'Open/LivePlan.md';
    const noteAbs = path.join(dirLive, 'memory', 'notes', 'Open', 'LivePlan.md');
    const noteCopyAbs = path.join(dirLive, 'memory', 'notes', 'Open', 'LivePlan.sync-conflict-20261229-120000-MAC01.md');
    await atomicWriteFile(noteAbs, '# LivePlan\n\nInitial seed.\n', 'utf8');

    const dayId = 'h-live-2026-12-28';
    const dayAbs = path.join(dirLive, 'memory', 'yours', '2026-12-28-live.md');
    const dayCopyAbs = path.join(dirLive, 'memory', 'yours', '2026-12-28-live.sync-conflict-20261229-120000-MAC01.md');
    const dayHead = `---\nid: ${dayId}\ndate: 2026-12-28\ntitle: 2026-12-28\nkind: journal\n---\n\n`;
    await atomicWriteFile(dayAbs, `${dayHead}Initial day seed.\n`, 'utf8');

    srv = await startServer({ archiveDir: dirLive, port: 0 });
    setIdenticalCopyQuietMs(200);
    try {
      const base = `http://${srv.host}:${srv.port}`;
      const headers = { 'X-Alexandria-Token': srv.token, 'Content-Type': 'application/json' };
      const scan = async () => {
        const res = await fetch(`${base}/api/sync/scan`, { method: 'POST', headers });
        assert.equal(res.status, 200);
        return res.json();
      };

      // 1. Save note in running app, drop identical copy, retire via running server, then edit from outside.
      const gotNote = await (await fetch(`${base}/api/notes/file?path=${encodeURIComponent(noteRel)}`, { headers })).json();
      const noteBefore = '# LivePlan\n\nSaved in app with teh typo.\nLine to delete outside.\n';
      const putNote = await fetch(`${base}/api/notes/file`, {
        method: 'PUT',
        headers,
        body: JSON.stringify({ path: noteRel, content: noteBefore, expectedRev: gotNote.note.rev }),
      });
      assert.equal(putNote.status, 200);
      await putNote.text();

      // 2. Save day entry in running app.
      const dayBeforeBody = 'Saved in app with teh typo.\nDay line to delete outside.\n';
      const putDay = await fetch(`${base}/api/memory/${dayId}`, {
        method: 'PUT',
        headers,
        body: JSON.stringify({ body: dayBeforeBody, was: 'Initial day seed.\n' }),
      });
      assert.equal(putDay.status, 200);
      await putDay.text();

      // 3. Create manuscript and save chapter 1 in running app.
      const createMs = await fetch(`${base}/api/manuscripts`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ title: 'Live Novel' }),
      });
      assert.equal(createMs.status, 201);
      const { manuscript } = await createMs.json();
      const msId = manuscript.id;
      const draftBefore = await (await fetch(`${base}/api/manuscripts/${msId}/draft`, { headers })).json();
      const chBefore = 'Saved chapter with teh typo.\nParagraph to delete outside.\n';
      const putCh = await fetch(`${base}/api/manuscripts/${msId}/draft`, {
        method: 'PUT',
        headers,
        body: JSON.stringify({
          base: { '1': null },
          order: [{ n: 1, title: 'Opening' }],
          texts: { '1': chBefore },
          orderRev: draftBefore.orderRev,
        }),
      });
      assert.equal(putCh.status, 200);
      await putCh.text();
      const draftSaved = await (await fetch(`${base}/api/manuscripts/${msId}/draft`, { headers })).json();
      const ch1 = draftSaved.manuscript.chapters[0];
      assert.ok(ch1?.file, 'chapter file exists on disk');
      const chFile = ch1.file;
      const chAbs = path.join(dirLive, 'manuscripts', msId, chFile);
      const chStem = chFile.replace(/\.md$/i, '');
      const chCopyAbs = path.join(dirLive, 'manuscripts', msId, `${chStem}.sync-conflict-20261229-120000-MAC01.md`);

      // Drop identical sync copies for all three files and let the hold retire them while the server runs.
      const noteDiskBefore = await fs.readFile(noteAbs, 'utf8');
      const dayDiskBefore = await fs.readFile(dayAbs, 'utf8');
      const chDiskBefore = await fs.readFile(chAbs, 'utf8');
      await atomicWriteFile(noteCopyAbs, noteDiskBefore, 'utf8');
      await atomicWriteFile(dayCopyAbs, dayDiskBefore, 'utf8');
      await atomicWriteFile(chCopyAbs, chDiskBefore, 'utf8');

      const s1 = await scan();
      assert.equal(s1.conflicts.length, 0, 'running app hides waiting identical copies');
      assert.equal(await exists(noteCopyAbs), true);
      assert.equal(await exists(dayCopyAbs), true);
      assert.equal(await exists(chCopyAbs), true);

      await sleep(230);
      const s2 = await scan();
      assert.equal(s2.conflicts.length, 0, 'running app retires waiting identical copies without conflicts');
      assert.equal(await exists(noteCopyAbs), false, 'running app retired note copy');
      assert.equal(await exists(dayCopyAbs), false, 'running app retired day copy');
      assert.equal(await exists(chCopyAbs), false, 'running app retired chapter copy');

      // Wait past skew (min(5s, quietMs/2) = 100 ms), then make ordinary external edits (fixing typo + deleting a line) to all three on disk.
      await sleep(130);
      const noteAfter = '# LivePlan\n\nSaved in app with the typo.\n';
      const dayAfterBody = 'Saved in app with the typo.\n';
      const chAfter = 'Saved chapter with the typo.\n';
      const chDiskAfter = chDiskBefore
        .replace('Saved chapter with teh typo.', 'Saved chapter with the typo.')
        .replace(/Paragraph to delete outside\.\r?\n?/g, '');
      assert.notEqual(chDiskAfter, chDiskBefore, 'external chapter edit changed chapter bytes on disk');
      await atomicWriteFile(noteAbs, noteAfter, 'utf8');
      await atomicWriteFile(dayAbs, `${dayHead}${dayAfterBody}`, 'utf8');
      await atomicWriteFile(chAbs, chDiskAfter, 'utf8');

      const s3 = await scan();
      assert.equal(s3.conflicts.length, 0, 'external edits to note, day, and chapter with app running must bring nothing back');
      assert.deepEqual(await fs.readdir(path.join(dirLive, 'memory', 'notes', 'Open')), ['LivePlan.md']);
      assert.deepEqual(await fs.readdir(path.join(dirLive, 'memory', 'yours')), ['2026-12-28-live.md']);
      assert.deepEqual(
        (await fs.readdir(path.join(dirLive, 'manuscripts', msId))).filter((f) => f.endsWith('.md')),
        [chFile]
      );

      // Confirm the running app reads back the edited text cleanly for all three.
      const noteAfterApi = await (await fetch(`${base}/api/notes/file?path=${encodeURIComponent(noteRel)}`, { headers })).json();
      assert.equal(noteAfterApi.note.content, noteAfter, 'running app serves edited note');
      const dayAfterApi = await (await fetch(`${base}/api/memory/${dayId}`, { headers })).json();
      assert.equal(dayAfterApi.body, dayAfterBody, 'running app serves edited day entry');
      const draftAfterApi = await (await fetch(`${base}/api/manuscripts/${msId}/draft`, { headers })).json();
      const chTextAfter = (draftAfterApi.texts[String(ch1.n).padStart(2, '0')] || Object.values(draftAfterApi.texts)[0])?.text || '';
      assert.match(chTextAfter, /Saved chapter with the typo\./, 'running app serves edited chapter');
      assert.doesNotMatch(chTextAfter, /Paragraph to delete outside/, 'deleted chapter line stays deleted');
    } finally {
      setIdenticalCopyQuietMs(null);
      await srv.close();
      srv = null;
      closeNoteIndex(dirLive);
    }
  });

  await check('waiting map cached on a folder listing is isolated per archive', async () => {
    const dirA = path.join(root, 'listing-cache-a');
    const dirB = path.join(root, 'listing-cache-b');
    await ensureArchiveLayout(dirA);
    await ensureArchiveLayout(dirB);
    setIdenticalCopyQuietMs(60_000);
    try {
      const content = '# Shared\n\nSame words in both archives.\n';
      const relPrimary = 'memory/notes/Open/Shared.md';
      const relCopy = 'memory/notes/Open/Shared.sync-conflict-20261229-120000-MAC01.md';
      await atomicWriteFile(path.join(dirA, ...relPrimary.split('/')), content, 'utf8');
      await atomicWriteFile(path.join(dirA, ...relCopy.split('/')), content, 'utf8');
      await atomicWriteFile(path.join(dirB, ...relCopy.split('/')), content, 'utf8');

      // Record relCopy as waiting in dirA's ledger, then remove dirA's primary so only the persisted waiting map matches.
      await reconcileSyncArchive(dirA, { autoMerge: true, cleanCache: false, force: true });
      await fs.unlink(path.join(dirA, ...relPrimary.split('/')));

      const sharedListing = ['Shared.sync-conflict-20261229-120000-MAC01.md', 'Other.md'];
      assert.equal(
        await isWaitingIdenticalCopy(dirA, relCopy, { siblingNames: sharedListing }),
        true,
        'archive A sees its persisted waiting copy'
      );
      assert.equal(
        await isWaitingIdenticalCopy(dirB, relCopy, { siblingNames: sharedListing }),
        false,
        'archive B must not inherit archive A waiting map via shared listing array'
      );
    } finally {
      setIdenticalCopyQuietMs(null);
      clearIdenticalHold(dirA);
      clearIdenticalHold(dirB);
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
