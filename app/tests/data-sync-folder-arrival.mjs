#!/usr/bin/env node
// Two-computer folder arrival and shared-archive settings test:
// 1. One-time shared default when another computer's mark is present alongside a closed folder or note,
//    keeping currently open folders (including empty ones) and root notes open by name, and never
//    re-applying after the person changes it.
// 2. In-app folder/note creation, rename, and move match single-computer open/closed results in the same request.
// 3. A new external folder arriving inside an open folder waits for updated settings or the quiet window,
//    across the server, a separate connector process, and server restarts.
// 4. A copy of a closed note's text or folder stays closed even while the original remains on disk.
// 5. Single-computer archives (including inside OneDrive/Documents with a local connector) keep exact existing behaviour.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { atomicWriteFile, atomicWriteJson } from '../server/fs-atomic.mjs';
import { startServer } from '../server/index.mjs';
import {
  isFolderAllowedForAgents,
  isNoteAllowedForAgents,
  readPrivacyDoc,
  setEntityAgentAccess,
  setFolderAgentAccess,
} from '../server/notes/privacy.mjs';
import { importObsidianVault } from '../server/notes/obsidian.mjs';
import { setAllowance, setExclusion } from '../server/memory/privacy.mjs';
import { legacyLocalMarkerKey, localComputerKey } from '../server/sync/archive-meta.mjs';
import { reconcileSyncArchive } from '../server/sync/engine.mjs';
import { setExternalFolderHoldMs } from '../server/sync/folder-arrival.mjs';
import { hasOtherComputerMark } from '../server/sync/shared.mjs';
import { closeNoteIndex } from '../server/notes/index-db.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MCP_SERVER_SCRIPT = path.resolve(__dirname, '..', 'server', 'mcp', 'server.mjs');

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

function makeClient(srv) {
  const base = `http://${srv.host}:${srv.port}`;
  const headers = { 'X-Alexandria-Token': srv.token, 'Content-Type': 'application/json' };
  return async (method, url, body) => {
    const res = await fetch(base + url, {
      method,
      headers,
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const data = await res.json();
    return { status: res.status, ok: res.ok, data };
  };
}

/** Run the standalone connector as a real second OS process and call one tool. */
function runConnectorTool(archiveDir, toolName, args = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [MCP_SERVER_SCRIPT, '--archive', archiveDir, '--agent', 'claude'], {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, ALEXANDRIA_ARCHIVE: archiveDir },
    });
    let stdout = '';
    let stderr = '';
    const responses = new Map();
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`Connector timed out (${toolName}). stderr: ${stderr}`));
    }, 15_000);

    const send = (obj) => child.stdin.write(`${JSON.stringify(obj)}\n`);
    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString('utf8');
      const lines = stdout.split(/\r?\n/);
      stdout = lines.pop() || '';
      for (const line of lines) {
        if (!line.trim()) continue;
        try {
          const msg = JSON.parse(line);
          if (msg.id !== undefined) responses.set(msg.id, msg);
          if (msg.id === 1) {
            send({ jsonrpc: '2.0', method: 'notifications/initialized', params: {} });
            send({
              jsonrpc: '2.0',
              id: 2,
              method: 'tools/call',
              params: { name: toolName, arguments: args },
            });
          } else if (msg.id === 2) {
            clearTimeout(timer);
            child.stdin.end();
            child.kill();
            const text = (msg.result?.content || []).map((c) => c.text || '').join('\n');
            resolve({ raw: msg, text });
          }
        } catch {}
      }
    });
    child.stderr.on('data', (d) => { stderr += d.toString('utf8'); });
    child.on('error', (err) => { clearTimeout(timer); reject(err); });
    send({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'test', version: '1.0' } },
    });
  });
}

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ax-folder-arrival-'));
const sharedDir = path.join(root, 'shared-lib');
const zeroRulesDir = path.join(root, 'shared-zero-rules');
const soloDir = path.join(root, 'OneDrive', 'Documents', 'solo-lib');
const subHoldDir = path.join(root, 'shared-subfolder-hold');
const copyDir = path.join(root, 'copy-stays-closed');

let srv = null;
let soloSrv = null;
let subSrv = null;

try {
  await check('single-computer archive (even in OneDrive/Documents with a connector process) keeps exact existing behaviour', async () => {
    await ensureArchiveLayout(soloDir);
    await atomicWriteFile(path.join(soloDir, 'memory', 'notes', 'Public', 'One.md'), '# One\n\nPublic solo note.\n', 'utf8');
    await atomicWriteFile(path.join(soloDir, 'memory', 'notes', 'Box', 'Closed.md'), '# Closed\n\nClosed solo note.\n', 'utf8');
    await setFolderAgentAccess(soloDir, 'Box', false);
    await atomicWriteJson(path.join(soloDir, 'privacy', 'external.json'), {
      version: 1,
      enabled: true,
      scope: 'all',
      agents: { claude: { connected: true } },
    });

    soloSrv = await startServer({ archiveDir: soloDir, port: 0 });
    await reconcileSyncArchive(soloDir, { autoMerge: false, force: true });

    // Running a standalone connector on the SAME computer must not look like another computer
    const listRes = await runConnectorTool(soloDir, 'list_notes', {});
    assert.ok(listRes.text.includes('Public/One.md'), 'connector sees open note');
    assert.ok(!listRes.text.includes('Box/Closed.md'), 'connector hides closed note');

    const doc = await readPrivacyDoc(soloDir);
    assert.equal(Boolean(doc.sharedNotesClosedOnce), false, 'shared default must not activate on one computer');
    assert.equal(doc.items.some((x) => x.ref === 'all:linked-notes'), false, 'all:linked-notes not added on one computer');

    // External folder, subfolder, and single file added from outside are immediately open on one computer
    await atomicWriteFile(path.join(soloDir, 'memory', 'notes', 'ExternalTop', 'Drop.md'), '# Drop\n\nDropped on one computer.\n', 'utf8');
    await atomicWriteFile(path.join(soloDir, 'memory', 'notes', 'Public', 'ExternalSub', 'Sub.md'), '# Sub\n\nDropped subfolder on one computer.\n', 'utf8');
    await atomicWriteFile(path.join(soloDir, 'memory', 'notes', 'Public', 'ExternalFile.md'), '# File\n\nDropped single file on one computer.\n', 'utf8');
    assert.equal(await isFolderAllowedForAgents(soloDir, 'ExternalTop'), true, 'external top folder open on one computer');
    assert.equal(await isFolderAllowedForAgents(soloDir, 'Public/ExternalSub'), true, 'external subfolder open on one computer');
    assert.equal(await isNoteAllowedForAgents(soloDir, 'Public/ExternalFile.md'), true, 'external single file open on one computer');
    await soloSrv.close();
    soloSrv = null;
  });

  await check('shared archive with zero closed note/folder rules does not add all:linked-notes', async () => {
    await ensureArchiveLayout(zeroRulesDir);
    await atomicWriteFile(path.join(zeroRulesDir, 'memory', 'notes', 'Notes', 'A.md'), '# A\n\nOpen note.\n', 'utf8');
    await atomicWriteJson(path.join(zeroRulesDir, 'archive.json'), {
      version: 1,
      settings: { count: 0, updated: new Date().toISOString() },
    });
    await atomicWriteJson(path.join(zeroRulesDir, '.alexandria', 'peers', 'other-mac.json'), {
      instanceId: 'darwin-other-1234-abc',
      machineId: 'darwin-other',
      computer: 'deadbeef1234',
      platform: 'darwin',
      pid: 1234,
      startedAt: new Date().toISOString(),
      heartbeatAt: new Date().toISOString(),
    });
    const zSrv = await startServer({ archiveDir: zeroRulesDir, port: 0 });
    try {
      await reconcileSyncArchive(zeroRulesDir, { autoMerge: false, force: true });
      const doc = await readPrivacyDoc(zeroRulesDir);
      assert.equal(Boolean(doc.sharedNotesClosedOnce), false);
      assert.equal(doc.items.some((x) => x.ref === 'all:linked-notes'), false);
      await atomicWriteFile(path.join(zeroRulesDir, 'memory', 'notes', 'Notes', 'IncomingZero.md'), '# Zero\n\nArchive has zero closed rules.\n', 'utf8');
      assert.equal(await isNoteAllowedForAgents(zeroRulesDir, 'Notes/IncomingZero.md'), true, 'external file open when archive has zero closed rules');
    } finally {
      await zSrv.close();
    }
  });

  await check('shared archive with a closed folder sets default once, keeps open folders and root notes open, and respects later changes', async () => {
    await ensureArchiveLayout(sharedDir);
    await atomicWriteFile(path.join(sharedDir, 'memory', 'notes', 'OpenFolder', 'Alpha.md'), '# Alpha\n\nOpen folder content.\n', 'utf8');
    await atomicWriteFile(path.join(sharedDir, 'memory', 'notes', 'OpenFolder', 'Sub', 'Deep.md'), '# Deep\n\nSubfolder content.\n', 'utf8');
    await atomicWriteFile(path.join(sharedDir, 'memory', 'notes', 'OpenFolder', 'Beta.md'), '# Beta\n\nSecond open note.\n', 'utf8');
    await atomicWriteFile(path.join(sharedDir, 'memory', 'notes', 'OpenFolder', 'Gamma.md'), '# Gamma\n\nThird open note.\n', 'utf8');
    await fs.mkdir(path.join(sharedDir, 'memory', 'notes', 'EmptyOpen'), { recursive: true });
    await atomicWriteFile(path.join(sharedDir, 'memory', 'notes', 'RootOpen.md'), '# Root\n\nRoot level open note.\n', 'utf8');
    await atomicWriteFile(path.join(sharedDir, 'memory', 'notes', 'Box', 'Item.md'), '# Item\n\nClosed folder item with distinct words.\n', 'utf8');
    await setFolderAgentAccess(sharedDir, 'Box', false);

    // Another computer's mark arrives
    await atomicWriteJson(path.join(sharedDir, '.alexandria', 'peers', 'other-mac.json'), {
      instanceId: 'darwin-other-5678-def',
      machineId: 'darwin-other',
      computer: 'cafe12345678',
      platform: 'darwin',
      pid: 5678,
      startedAt: new Date().toISOString(),
      heartbeatAt: new Date().toISOString(),
    });

    srv = await startServer({ archiveDir: sharedDir, port: 0 });
    await reconcileSyncArchive(sharedDir, { autoMerge: false, force: true });

    const doc = await readPrivacyDoc(sharedDir);
    assert.equal(doc.sharedNotesClosedOnce, true, 'sharedNotesClosedOnce written');
    assert.ok(doc.items.some((x) => x.ref === 'all:linked-notes'), 'all:linked-notes added');
    assert.ok(doc.allow.some((x) => x.ref === 'note-folder:OpenFolder'), 'OpenFolder kept open by name');
    assert.ok(doc.allow.some((x) => x.ref === 'note-folder:EmptyOpen'), 'empty open folder kept open by name');
    assert.ok(doc.allow.some((x) => x.ref === 'note:RootOpen.md'), 'root open note kept open by name');
    assert.equal(await isNoteAllowedForAgents(sharedDir, 'OpenFolder/Alpha.md'), true);
    assert.equal(await isFolderAllowedForAgents(sharedDir, 'EmptyOpen'), true);
    assert.equal(await isNoteAllowedForAgents(sharedDir, 'RootOpen.md'), true);
    assert.equal(await isNoteAllowedForAgents(sharedDir, 'Box/Item.md'), false);

    // A brand-new top-level folder appearing from outside is closed until a rule opens it
    await atomicWriteFile(path.join(sharedDir, 'memory', 'notes', 'FromOutside', 'Arrived.md'), '# Arrived\n\nFrom another computer.\n', 'utf8');
    assert.equal(await isFolderAllowedForAgents(sharedDir, 'FromOutside'), false, 'external top folder closed by default');
    assert.equal(await isNoteAllowedForAgents(sharedDir, 'FromOutside/Arrived.md'), false);

    // Writing a note or creating a subfolder inside an arriving external folder must NOT open it
    const apiPre = makeClient(srv);
    const inArrivedNote = await apiPre('POST', '/api/notes/file', {
      path: 'FromOutside/AddedHere.md',
      content: '# Added\n\nAdded inside arriving folder.\n',
    });
    assert.equal(inArrivedNote.status, 201);
    assert.equal(await isFolderAllowedForAgents(sharedDir, 'FromOutside'), false, 'writing inside arriving top folder keeps it closed');
    assert.equal(await isNoteAllowedForAgents(sharedDir, 'FromOutside/AddedHere.md'), false);
    const inArrivedSub = await apiPre('POST', '/api/notes/folder', { path: 'FromOutside/Nested' });
    assert.equal(inArrivedSub.status, 201);
    assert.equal(await isFolderAllowedForAgents(sharedDir, 'FromOutside'), false, 'creating subfolder inside arriving top folder keeps it closed');
    assert.equal(await isFolderAllowedForAgents(sharedDir, 'FromOutside/Nested'), false);

    // Renaming an arriving closed folder must NOT open it
    const renArrived = await apiPre('POST', '/api/notes/move', { from: 'FromOutside', to: 'FromOutsideRenamed' });
    assert.equal(renArrived.status, 200);
    assert.equal(await isFolderAllowedForAgents(sharedDir, 'FromOutsideRenamed'), false, 'renaming arriving closed folder keeps it closed');
    assert.equal(await isNoteAllowedForAgents(sharedDir, 'FromOutsideRenamed/Arrived.md'), false);
  });

  await check('in-app create, rename, and move match single-computer behaviour in the same request', async () => {
    const api = makeClient(srv);

    // Create a new folder in the app -> open immediately in the same request
    const mk = await api('POST', '/api/notes/folder', { path: 'Studies' });
    assert.equal(mk.status, 201);
    assert.equal(await isFolderAllowedForAgents(sharedDir, 'Studies'), true, 'in-app created folder is open');

    // Create a new root note in the app -> open immediately in the same request
    const cr = await api('POST', '/api/notes/file', { path: 'Scratch.md', content: '# Scratch\n\nWritten in the app.\n' });
    assert.equal(cr.status, 201);
    assert.equal(cr.data.note.allowAgents, true, 'response reports allowAgents true');
    assert.equal(await isNoteAllowedForAgents(sharedDir, 'Scratch.md'), true, 'in-app root note is open');

    // Move an open subfolder to root -> stays open
    const mvSub = await api('POST', '/api/notes/move', { from: 'OpenFolder/Sub', to: 'Sub' });
    assert.equal(mvSub.status, 200);
    assert.equal(await isFolderAllowedForAgents(sharedDir, 'Sub'), true, 'moved open subfolder stays open');
    assert.equal(await isNoteAllowedForAgents(sharedDir, 'Sub/Deep.md'), true);

    // Move an open note to root -> stays open
    const mvNote = await api('POST', '/api/notes/move', { from: 'OpenFolder/Beta.md', to: 'Beta.md' });
    assert.equal(mvNote.status, 200);
    assert.equal(await isNoteAllowedForAgents(sharedDir, 'Beta.md'), true, 'moved open note at root stays open');

    // Move an open note into a closed folder -> becomes closed
    const mvClosed = await api('POST', '/api/notes/move', { from: 'OpenFolder/Gamma.md', to: 'Box/Gamma.md' });
    assert.equal(mvClosed.status, 200);
    assert.equal(await isNoteAllowedForAgents(sharedDir, 'Box/Gamma.md'), false, 'note moved into closed folder is closed');

    // Rename closed folder Box -> BoxTwo -> stays closed; recreating former name Box stays closed
    const mvBox = await api('POST', '/api/notes/move', { from: 'Box', to: 'BoxTwo' });
    assert.equal(mvBox.status, 200);
    assert.equal(await isFolderAllowedForAgents(sharedDir, 'BoxTwo'), false, 'renamed closed folder stays closed');
    const mkOld = await api('POST', '/api/notes/folder', { path: 'Box' });
    assert.equal(mkOld.status, 201);
    assert.equal(await isFolderAllowedForAgents(sharedDir, 'Box'), false, 'recreated former closed name stays closed');
  });

  await check('removing all:linked-notes is never undone by reconcile or restart', async () => {
    await setExclusion(sharedDir, 'all:linked-notes', false);
    const afterRemove = await readPrivacyDoc(sharedDir);
    assert.equal(afterRemove.sharedNotesClosedOnce, true, 'sharedNotesClosedOnce kept after person changes it');
    assert.equal(afterRemove.items.some((x) => x.ref === 'all:linked-notes'), false);

    await reconcileSyncArchive(sharedDir, { autoMerge: false, force: true });
    await srv.close();
    srv = await startServer({ archiveDir: sharedDir, port: 0 });
    await reconcileSyncArchive(sharedDir, { autoMerge: false, force: true });
    await isNoteAllowedForAgents(sharedDir, 'OpenFolder/Alpha.md');

    const afterRestart = await readPrivacyDoc(sharedDir);
    assert.equal(afterRestart.sharedNotesClosedOnce, true);
    assert.equal(afterRestart.items.some((x) => x.ref === 'all:linked-notes'), false, 'all:linked-notes never re-added');
    await srv.close();
    srv = null;
  });

  await check('external subfolder inside an open folder waits for updated rules or quiet window across server, connector process, and restart', async () => {
    await ensureArchiveLayout(subHoldDir);
    await atomicWriteFile(path.join(subHoldDir, 'memory', 'notes', 'Reading', 'Base.md'), '# Base\n\nExisting open reading note.\n', 'utf8');
    await atomicWriteFile(path.join(subHoldDir, 'memory', 'notes', 'Vault', 'Keep.md'), '# Keep\n\nExisting closed folder.\n', 'utf8');
    await setFolderAgentAccess(subHoldDir, 'Vault', false);
    await atomicWriteJson(path.join(subHoldDir, 'privacy', 'external.json'), {
      version: 1,
      enabled: true,
      scope: 'all',
      agents: { claude: { connected: true } },
    });
    await atomicWriteJson(path.join(subHoldDir, '.alexandria', 'peers', 'other-pc.json'), {
      instanceId: 'win32-other-7777-xyz',
      machineId: 'win32-other',
      computer: 'face12345678',
      platform: 'win32',
      pid: 7777,
      startedAt: new Date().toISOString(),
      heartbeatAt: new Date().toISOString(),
    });

    subSrv = await startServer({ archiveDir: subHoldDir, port: 0 });
    await reconcileSyncArchive(subHoldDir, { autoMerge: false, force: true });
    assert.equal(await isNoteAllowedForAgents(subHoldDir, 'Reading/Base.md'), true);

    // An external subfolder arrives inside open folder Reading/ with an old preserved mtime (2 days ago)
    const incomingPath = path.join(subHoldDir, 'memory', 'notes', 'Reading', 'Incoming', 'Note.md');
    const uniqueToken = 'zebra-lantern-harbor-9941';
    await atomicWriteFile(incomingPath, `# Incoming\n\nUnique phrase ${uniqueToken}.\n`, 'utf8');
    const twoDaysAgo = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);
    await fs.utimes(incomingPath, twoDaysAgo, twoDaysAgo);

    // 1. Held back in the server
    assert.equal(await isFolderAllowedForAgents(subHoldDir, 'Reading/Incoming'), false, 'held back in server');
    assert.equal(await isNoteAllowedForAgents(subHoldDir, 'Reading/Incoming/Note.md'), false, 'note inside held subfolder blocked');
    assert.equal(await isNoteAllowedForAgents(subHoldDir, 'Reading/Base.md'), true, 'existing sibling stays open');

    // Writing a new note or subfolder inside a held arriving subfolder must NOT release its hold
    const subApi = makeClient(subSrv);
    const wroteInHeld = await subApi('POST', '/api/notes/file', {
      path: 'Reading/Incoming/LocalAdd.md',
      content: '# LocalAdd\n\nWritten while subfolder is still held.\n',
    });
    assert.equal(wroteInHeld.status, 201);
    assert.equal(await isFolderAllowedForAgents(subHoldDir, 'Reading/Incoming'), false, 'writing a note inside held subfolder keeps hold');
    assert.equal(await isNoteAllowedForAgents(subHoldDir, 'Reading/Incoming/LocalAdd.md'), false);
    const subInHeld = await subApi('POST', '/api/notes/folder', { path: 'Reading/Incoming/Deep' });
    assert.equal(subInHeld.status, 201);
    assert.equal(await isFolderAllowedForAgents(subHoldDir, 'Reading/Incoming'), false, 'creating subfolder inside held subfolder keeps hold');

    // 2. Held back in a real standalone connector process
    const mcpList = await runConnectorTool(subHoldDir, 'list_notes', {});
    assert.ok(mcpList.text.includes('Reading/Base.md'), 'connector lists existing open note');
    assert.ok(!mcpList.text.includes('Incoming'), 'connector hides held subfolder');
    const mcpSearch = await runConnectorTool(subHoldDir, 'search_archive', { query: uniqueToken, kind: 'linked-note' });
    assert.ok(!mcpSearch.text.includes(uniqueToken), 'connector search does not return held subfolder text');

    // 3. Held back across a server restart
    await subSrv.close();
    subSrv = await startServer({ archiveDir: subHoldDir, port: 0 });
    assert.equal(await isFolderAllowedForAgents(subHoldDir, 'Reading/Incoming'), false, 'still held after server restart');
    const mcpAfterRestart = await runConnectorTool(subHoldDir, 'list_notes', {});
    assert.ok(!mcpAfterRestart.text.includes('Incoming'), 'connector still hides held subfolder after restart');

    // 3b. A purely local settings change on this computer (creating an unrelated folder) must NOT release the hold
    const localApi = makeClient(subSrv);
    const unrelated = await localApi('POST', '/api/notes/folder', { path: 'UnrelatedLocal' });
    assert.equal(unrelated.status, 201);
    assert.equal(await isFolderAllowedForAgents(subHoldDir, 'UnrelatedLocal'), true, 'local folder opens immediately');
    assert.equal(await isFolderAllowedForAgents(subHoldDir, 'Reading/Incoming'), false, 'unrelated local settings edit keeps arriving subfolder held');

    // 4. When rules file updates externally after arrival (e.g., another computer synced updated exclusions.json), it settles
    const currentDoc = await readPrivacyDoc(subHoldDir);
    await atomicWriteJson(path.join(subHoldDir, 'privacy', 'exclusions.json'), {
      ...currentDoc,
      updated: new Date(Date.now() + 1000).toISOString(),
    });
    assert.equal(await isFolderAllowedForAgents(subHoldDir, 'Reading/Incoming'), true, 'released once rules file updates');
    assert.equal(await isNoteAllowedForAgents(subHoldDir, 'Reading/Incoming/Note.md'), true);

    // 4b. Explicitly opening a waiting subfolder in this app releases it immediately
    await atomicWriteFile(path.join(subHoldDir, 'memory', 'notes', 'Reading', 'ManualOpen', 'Page.md'), '# Page\n\nWaiting subfolder.\n', 'utf8');
    assert.equal(await isFolderAllowedForAgents(subHoldDir, 'Reading/ManualOpen'), false, 'new arriving subfolder held');
    const openNow = await localApi('PUT', '/api/notes/privacy', { folders: [{ folder: 'Reading/ManualOpen', allowAgents: true }] });
    assert.equal(openNow.status, 200);
    assert.equal(await isFolderAllowedForAgents(subHoldDir, 'Reading/ManualOpen'), true, 'explicit opening releases waiting subfolder');

    // 4c. Single file arriving from outside inside an open folder follows the exact same hold rule
    const singleFileAbs = path.join(subHoldDir, 'memory', 'notes', 'Reading', 'FromOtherFile.md');
    const fileToken = 'amber-compass-fjord-7732';
    await atomicWriteFile(singleFileAbs, `# From Other\n\nUnique token ${fileToken}.\n`, 'utf8');
    await fs.utimes(singleFileAbs, twoDaysAgo, twoDaysAgo);

    // Held in server, connector process, and across restart; person can read and edit immediately
    assert.equal(await isNoteAllowedForAgents(subHoldDir, 'Reading/FromOtherFile.md'), false, 'arriving single file held in server');
    const readOwn = await localApi('GET', '/api/notes/file?path=' + encodeURIComponent('Reading/FromOtherFile.md'));
    assert.equal(readOwn.status, 200, 'person reads arriving file immediately');
    const editOwn = await localApi('PUT', '/api/notes/file', {
      path: 'Reading/FromOtherFile.md',
      content: `${readOwn.data.note.content}\nLocal note edit while waiting.\n`,
      expectedRev: readOwn.data.note.rev,
    });
    assert.equal(editOwn.status, 200, 'person edits arriving file immediately');
    assert.equal(await isNoteAllowedForAgents(subHoldDir, 'Reading/FromOtherFile.md'), false, 'editing waiting file keeps its hold');

    // Unrelated local settings edit does NOT release a waiting single file
    const unrelatedTwo = await localApi('POST', '/api/notes/folder', { path: 'UnrelatedForFile' });
    assert.equal(unrelatedTwo.status, 201);
    assert.equal(await isNoteAllowedForAgents(subHoldDir, 'Reading/FromOtherFile.md'), false, 'local settings edit keeps arriving file held');

    // Held in standalone connector process and across restart
    const mcpFileList = await runConnectorTool(subHoldDir, 'list_notes', {});
    assert.ok(!mcpFileList.text.includes('FromOtherFile.md'), 'connector hides arriving single file');
    const mcpFileSearch = await runConnectorTool(subHoldDir, 'search_archive', { query: fileToken, kind: 'linked-note' });
    assert.ok(!mcpFileSearch.text.includes(fileToken), 'connector search hides arriving single file text');

    await subSrv.close();
    subSrv = await startServer({ archiveDir: subHoldDir, port: 0 });
    const postRestartApi = makeClient(subSrv);
    assert.equal(await isNoteAllowedForAgents(subHoldDir, 'Reading/FromOtherFile.md'), false, 'arriving single file still held after restart');

    // External update to settings file releases waiting single file immediately
    const docBeforeFileRelease = await readPrivacyDoc(subHoldDir);
    await atomicWriteJson(path.join(subHoldDir, 'privacy', 'exclusions.json'), {
      ...docBeforeFileRelease,
      updated: new Date(Date.now() + 2000).toISOString(),
    });
    assert.equal(await isNoteAllowedForAgents(subHoldDir, 'Reading/FromOtherFile.md'), true, 'arriving single file opens once external settings update');

    // Editing an ALREADY-KNOWN open file from outside stays open immediately (no wait)
    await atomicWriteFile(
      path.join(subHoldDir, 'memory', 'notes', 'Reading', 'Base.md'),
      '# Base\n\nExisting open note updated from another computer.\n',
      'utf8'
    );
    assert.equal(await isNoteAllowedForAgents(subHoldDir, 'Reading/Base.md'), true, 'edit of existing open file stays open');

    // Files written by this app (createNote, moveNoteOrFolder, and Obsidian import) are NOT held
    const appCreated = await postRestartApi('POST', '/api/notes/file', {
      path: 'Reading/WrittenByApp.md',
      content: '# App Note\n\nCreated in app inside open folder.\n',
    });
    assert.equal(appCreated.status, 201);
    assert.equal(await isNoteAllowedForAgents(subHoldDir, 'Reading/WrittenByApp.md'), true, 'in-app created file is immediately open');

    const vaultSrc = path.join(root, 'mini-vault');
    await atomicWriteFile(path.join(vaultSrc, 'Reading', 'ImportedNote.md'), '# Imported\n\nBrought in through Import.\n', 'utf8');
    await importObsidianVault(subHoldDir, {
      vaultPath: vaultSrc,
      folders: [{ folder: 'Reading', action: 'notes', allowAgents: true }],
    });
    assert.equal(await isNoteAllowedForAgents(subHoldDir, 'Reading/ImportedNote.md'), true, 'imported note is immediately open');

    // Explicitly opening a waiting single file via entity settings releases it immediately
    await atomicWriteFile(path.join(subHoldDir, 'memory', 'notes', 'Reading', 'ManualFile.md'), '# Manual\n\nWaiting single file.\n', 'utf8');
    assert.equal(await isNoteAllowedForAgents(subHoldDir, 'Reading/ManualFile.md'), false, 'new arriving single file held');
    await setEntityAgentAccess(subHoldDir, [{ ref: 'note:Reading/ManualFile.md', kind: 'linked-note', label: 'ManualFile.md', allowAgents: true }]);
    assert.equal(await isNoteAllowedForAgents(subHoldDir, 'Reading/ManualFile.md'), true, 'explicit note opening releases waiting file');

    // Quiet-window release for a single arriving file (size change resets quiet clock)
    setExternalFolderHoldMs(220);
    try {
      const quietFile = path.join(subHoldDir, 'memory', 'notes', 'Reading', 'QuietFile.md');
      await atomicWriteFile(quietFile, '# Quiet\n\nFirst bytes.\n', 'utf8');
      await fs.utimes(quietFile, twoDaysAgo, twoDaysAgo);
      assert.equal(await isNoteAllowedForAgents(subHoldDir, 'Reading/QuietFile.md'), false, 'quiet single file held initially');

      await new Promise((r) => setTimeout(r, 130));
      await atomicWriteFile(quietFile, '# Quiet\n\nFirst bytes plus more text arriving.\n', 'utf8');
      await fs.utimes(quietFile, twoDaysAgo, twoDaysAgo);
      assert.equal(await isNoteAllowedForAgents(subHoldDir, 'Reading/QuietFile.md'), false, 'size change keeps single file held');

      await new Promise((r) => setTimeout(r, 120));
      assert.equal(await isNoteAllowedForAgents(subHoldDir, 'Reading/QuietFile.md'), false, 'quiet timer reset by size change');

      await new Promise((r) => setTimeout(r, 180));
      assert.equal(await isNoteAllowedForAgents(subHoldDir, 'Reading/QuietFile.md'), true, 'single file opens after full quiet window');
    } finally {
      setExternalFolderHoldMs(null);
    }

    // 5. Quiet-window release (and reset when more files arrive, ignoring old mtimes)
    setExternalFolderHoldMs(220);
    try {
      const quietA = path.join(subHoldDir, 'memory', 'notes', 'Reading', 'QuietSub', 'One.md');
      await atomicWriteFile(quietA, '# One\n\nQuiet subfolder first file.\n', 'utf8');
      await fs.utimes(quietA, twoDaysAgo, twoDaysAgo);
      assert.equal(await isFolderAllowedForAgents(subHoldDir, 'Reading/QuietSub'), false, 'quiet subfolder held initially');

      // Halfway through, a second file arrives (also with old preserved mtime) -> resets quiet timer
      await new Promise((r) => setTimeout(r, 130));
      const quietB = path.join(subHoldDir, 'memory', 'notes', 'Reading', 'QuietSub', 'Two.md');
      await atomicWriteFile(quietB, '# Two\n\nSecond file resets quiet window.\n', 'utf8');
      await fs.utimes(quietB, twoDaysAgo, twoDaysAgo);
      assert.equal(await isFolderAllowedForAgents(subHoldDir, 'Reading/QuietSub'), false, 'still held after new file arrived');

      await new Promise((r) => setTimeout(r, 120));
      assert.equal(await isFolderAllowedForAgents(subHoldDir, 'Reading/QuietSub'), false, 'quiet window was reset by second file');

      await new Promise((r) => setTimeout(r, 180));
      assert.equal(await isFolderAllowedForAgents(subHoldDir, 'Reading/QuietSub'), true, 'released after full quiet window');
    } finally {
      setExternalFolderHoldMs(null);
    }

    await subSrv.close();
    subSrv = null;
  });

  await check('a copy of a closed note or closed folder stays closed even while the original remains on disk', async () => {
    await ensureArchiveLayout(copyDir);
    await atomicWriteFile(
      path.join(copyDir, 'memory', 'notes', 'Closed', 'Diary.md'),
      '# Diary\n\nThis closed note carries distinctive words that should remain closed wherever copied.\n',
      'utf8'
    );
    await atomicWriteFile(
      path.join(copyDir, 'memory', 'notes', 'Closed', 'Sibling.md'),
      '# Sibling\n\nOriginal sibling words inside the closed folder.\n',
      'utf8'
    );
    await atomicWriteFile(
      path.join(copyDir, 'memory', 'notes', 'Open', 'Regular.md'),
      '# Regular\n\nRegular open note that should remain open.\n',
      'utf8'
    );
    await setFolderAgentAccess(copyDir, 'Closed', false);

    // Prime fingerprints via an initial check
    assert.equal(await isNoteAllowedForAgents(copyDir, 'Closed/Diary.md'), false);
    assert.equal(await isNoteAllowedForAgents(copyDir, 'Open/Regular.md'), true);

    // 1. Copy a single closed note into an existing open folder while the original stays on disk
    await fs.copyFile(
      path.join(copyDir, 'memory', 'notes', 'Closed', 'Diary.md'),
      path.join(copyDir, 'memory', 'notes', 'Open', 'DiaryCopy.md')
    );
    assert.equal(await isNoteAllowedForAgents(copyDir, 'Open/DiaryCopy.md'), false, 'copied note stays closed while original remains');
    assert.equal(await isNoteAllowedForAgents(copyDir, 'Closed/Diary.md'), false, 'original stays closed');
    assert.equal(await isNoteAllowedForAgents(copyDir, 'Open/Regular.md'), true, 'existing open folder stays open');

    // 2. Copy/out-of-order rename the closed folder into a new folder (with an edited sibling) while Closed/ stays on disk
    await fs.mkdir(path.join(copyDir, 'memory', 'notes', 'Open', 'CopiedFolder'), { recursive: true });
    await fs.copyFile(
      path.join(copyDir, 'memory', 'notes', 'Closed', 'Diary.md'),
      path.join(copyDir, 'memory', 'notes', 'Open', 'CopiedFolder', 'Diary.md')
    );
    await atomicWriteFile(
      path.join(copyDir, 'memory', 'notes', 'Open', 'CopiedFolder', 'Sibling.md'),
      '# Sibling\n\nEdited sibling text written before the rename synced.\n',
      'utf8'
    );
    assert.equal(await isFolderAllowedForAgents(copyDir, 'Open/CopiedFolder'), false, 'copied folder is closed while original folder remains');
    assert.equal(await isNoteAllowedForAgents(copyDir, 'Open/CopiedFolder/Sibling.md'), false, 'edited sibling inside copied folder is closed');
    assert.equal(await isFolderAllowedForAgents(copyDir, 'Closed'), false, 'original closed folder stays closed');
    assert.equal(await isNoteAllowedForAgents(copyDir, 'Open/Regular.md'), true, 'unrelated open note stays open');

    // 3. Copying a closed folder that contains an opened note keeps the original opened note open
    //    and keeps the copied note inside the new folder closed.
    await atomicWriteFile(
      path.join(copyDir, 'memory', 'notes', 'Closed', 'Exception.md'),
      '# Exception\n\nThis note was opened by hand inside the closed folder.\n',
      'utf8'
    );
    await setAllowance(copyDir, 'note:Closed/Exception.md', true);
    assert.equal(await isNoteAllowedForAgents(copyDir, 'Closed/Exception.md'), true, 'exception note is open');
    await fs.cp(
      path.join(copyDir, 'memory', 'notes', 'Closed'),
      path.join(copyDir, 'memory', 'notes', 'CopiedWithException'),
      { recursive: true }
    );
    assert.equal(await isNoteAllowedForAgents(copyDir, 'Closed/Exception.md'), true, 'original exception note stays open after folder copy');
    assert.equal(await isNoteAllowedForAgents(copyDir, 'CopiedWithException/Exception.md'), false, 'copied exception note inside copied folder stays closed');
    assert.equal(await isNoteAllowedForAgents(copyDir, 'CopiedWithException/Diary.md'), false, 'copied closed note stays closed');
  });

  await check('moving, renaming, or opening a single-computer library via link keeps it single-computer', async () => {
    const dirA = path.join(root, 'SingleOriginal');
    const dirB = path.join(root, 'SingleRenamed');
    const dirLink = path.join(root, 'SingleLink');
    await ensureArchiveLayout(dirA);
    await atomicWriteFile(path.join(dirA, 'memory', 'notes', 'Open', 'One.md'), '# One\n\nOpen note.\n', 'utf8');
    await atomicWriteFile(path.join(dirA, 'memory', 'notes', 'Box', 'Item.md'), '# Item\n\nFolder item.\n', 'utf8');
    await setFolderAgentAccess(dirA, 'Box', false);
    await atomicWriteJson(path.join(dirA, '.alexandria', `settings-state-${legacyLocalMarkerKey(dirA)}.json`), {
      version: 1,
      settled: true,
      at: new Date().toISOString(),
    });

    const srvA = await startServer({ archiveDir: dirA, port: 0 });
    try {
      await reconcileSyncArchive(dirA, { autoMerge: false, force: true });
      assert.equal(await hasOtherComputerMark(dirA), false);
      assert.equal(Boolean((await readPrivacyDoc(dirA)).sharedNotesClosedOnce), false);
      const alexFiles = await fs.readdir(path.join(dirA, '.alexandria'));
      assert.ok(alexFiles.includes(`settings-state-${localComputerKey()}.json`));
    } finally {
      await srvA.close();
      closeNoteIndex(dirA);
    }

    await fs.rename(dirA, dirB);
    const srvB = await startServer({ archiveDir: dirB, port: 0 });
    try {
      await reconcileSyncArchive(dirB, { autoMerge: false, force: true });
      assert.equal(await hasOtherComputerMark(dirB), false);
      assert.equal(Boolean((await readPrivacyDoc(dirB)).sharedNotesClosedOnce), false);
      await atomicWriteFile(path.join(dirB, 'memory', 'notes', 'NewRoot.md'), '# NewRoot\n\nOpen.\n', 'utf8');
      assert.equal(await isNoteAllowedForAgents(dirB, 'NewRoot.md'), true);
    } finally {
      await srvB.close();
      closeNoteIndex(dirB);
    }

    await fs.symlink(dirB, dirLink, process.platform === 'win32' ? 'junction' : 'dir');
    const srvL = await startServer({ archiveDir: dirLink, port: 0 });
    try {
      await reconcileSyncArchive(dirLink, { autoMerge: false, force: true });
      assert.equal(await hasOtherComputerMark(dirLink), false);
      assert.equal(Boolean((await readPrivacyDoc(dirLink)).sharedNotesClosedOnce), false);
    } finally {
      await srvL.close();
      closeNoteIndex(dirLink);
    }
  });
} finally {
  setExternalFolderHoldMs(null);
  if (srv) await srv.close().catch(() => {});
  if (soloSrv) await soloSrv.close().catch(() => {});
  if (subSrv) await subSrv.close().catch(() => {});
  for (const d of [sharedDir, zeroRulesDir, soloDir, subHoldDir, copyDir]) {
    try { closeNoteIndex(d); } catch {}
  }
  await fs.rm(root, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
}

if (failed > 0) process.exit(1);
console.log('ALL PASSED');
