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
import { createArchiveBackup, restoreArchiveBackup } from '../server/export/backup.mjs';
import { atomicWriteFile, atomicWriteJson } from '../server/fs-atomic.mjs';
import { captureArchiveSnapshot, getMachineHistoryTag } from '../server/history/engine.mjs';
import { wasRenamed } from '../server/history/renamed.mjs';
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
import {
  clearSettingsPendingCache,
  legacyLocalMarkerKey,
  localComputerKey,
  localHistoryTag,
  settingsPending,
} from '../server/sync/archive-meta.mjs';
import { reconcileSyncArchive } from '../server/sync/engine.mjs';
import { inspectRulesSig, setExternalFolderHoldMs } from '../server/sync/folder-arrival.mjs';
import { hasOtherComputerMark } from '../server/sync/shared.mjs';
import { closeNoteIndex } from '../server/notes/index-db.mjs';
import { learnNoteRules } from '../server/notes/moved-outside.mjs';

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
const prevAppData = process.env.ALEXANDRIA_APP_DATA;
process.env.ALEXANDRIA_APP_DATA = path.join(root, 'app-data-main');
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

  await check('upgrading from path-keyed markers carries over both state files and keeps waiting folders held', async () => {
    const upDir = path.join(root, 'UpgradeFrom0211');
    await ensureArchiveLayout(upDir);
    await atomicWriteFile(path.join(upDir, 'memory', 'notes', 'Reading', 'Base.md'), '# Base\n\nExisting reading note.\n', 'utf8');
    await atomicWriteFile(path.join(upDir, 'memory', 'notes', 'Box', 'Closed.md'), '# Closed\n\nClosed folder item.\n', 'utf8');
    await atomicWriteFile(path.join(upDir, 'memory', 'notes', 'Reading', 'Waiting', 'Note.md'), '# Waiting\n\nArrived from outside before upgrade.\n', 'utf8');
    await atomicWriteFile(path.join(upDir, 'memory', 'notes', 'Reading', 'WaitingFile.md'), '# WaitingFile\n\nSingle file waiting before upgrade.\n', 'utf8');
    await setFolderAgentAccess(upDir, 'Box', false);

    // Write the exact marker files left behind by 0.2.11 (path-keyed settings-state and known-folders)
    // alongside another computer's settings-state marker.
    const oldKey = legacyLocalMarkerKey(upDir);
    const curSig = (await inspectRulesSig(upDir)).sig;
    const now = Date.now();
    await atomicWriteJson(path.join(upDir, '.alexandria', `settings-state-${oldKey}.json`), {
      version: 1,
      settled: true,
      at: new Date(now).toISOString(),
    });
    await atomicWriteJson(path.join(upDir, '.alexandria', 'settings-state-otherpc00001.json'), {
      version: 1,
      settled: true,
      at: new Date(now).toISOString(),
    });
    await atomicWriteJson(path.join(upDir, '.alexandria', `known-folders-${oldKey}.json`), {
      version: 1,
      sharedSeen: true,
      known: ['Box', 'Reading'],
      arrived: {
        'Reading/Waiting': {
          firstSeenAt: now - 5000,
          lastChangedAt: now - 1000,
          rulesSig: curSig,
          snapshot: 'old-snap',
        },
      },
      knownFiles: ['Box/Closed.md', 'Reading/Base.md'],
      arrivedFiles: {
        'Reading/WaitingFile.md': {
          firstSeenAt: now - 5000,
          lastChangedAt: now - 1000,
          rulesSig: curSig,
          size: 56,
        },
      },
    });

    const srvUp = await startServer({ archiveDir: upDir, port: 0 });
    try {
      await reconcileSyncArchive(upDir, { autoMerge: false, force: true });
      assert.equal(await isFolderAllowedForAgents(upDir, 'Reading/Waiting'), false, 'waiting folder stays held after upgrade');
      assert.equal(await isNoteAllowedForAgents(upDir, 'Reading/Waiting/Note.md'), false, 'note inside waiting folder stays held');
      assert.equal(await isNoteAllowedForAgents(upDir, 'Reading/WaitingFile.md'), false, 'waiting file stays held after upgrade');
      assert.equal(await isNoteAllowedForAgents(upDir, 'Reading/Base.md'), true, 'known open note stays open');

      const alexFiles = await fs.readdir(path.join(upDir, '.alexandria'));
      const curKey = localComputerKey();
      assert.ok(alexFiles.includes(`settings-state-${curKey}.json`), 'settings-state copied to install key');
      assert.ok(alexFiles.includes(`known-folders-${curKey}.json`), 'known-folders copied to install key');
      assert.ok(alexFiles.includes(`settings-state-${oldKey}.json`), 'legacy settings-state kept for other computers on same path');
      assert.ok(alexFiles.includes(`known-folders-${oldKey}.json`), 'legacy known-folders kept for other computers on same path');
    } finally {
      await srvUp.close();
      closeNoteIndex(upDir);
    }

    // Stays held across a restart as well
    const srvUp2 = await startServer({ archiveDir: upDir, port: 0 });
    try {
      assert.equal(await isFolderAllowedForAgents(upDir, 'Reading/Waiting'), false, 'waiting folder still held after restart');
      assert.equal(await isNoteAllowedForAgents(upDir, 'Reading/WaitingFile.md'), false, 'waiting file still held after restart');
    } finally {
      await srvUp2.close();
      closeNoteIndex(upDir);
    }

    // Also test upgrading when the library was moved to a new path before the upgrade
    const movedBeforeUp = path.join(root, 'MovedBeforeUpgrade');
    await ensureArchiveLayout(movedBeforeUp);
    await atomicWriteFile(path.join(movedBeforeUp, 'memory', 'notes', 'Reading', 'Base.md'), '# Base\n\nKnown.\n', 'utf8');
    await atomicWriteFile(path.join(movedBeforeUp, 'memory', 'notes', 'ArrivedTop', 'Item.md'), '# Item\n\nWaiting top folder.\n', 'utf8');
    await atomicWriteFile(path.join(movedBeforeUp, 'memory', 'notes', 'Box', 'Item.md'), '# Box\n\nClosed.\n', 'utf8');
    await setFolderAgentAccess(movedBeforeUp, 'Box', false);
    const oldUnmatchedKey = 'deadbeef9999';
    const movedSig = (await inspectRulesSig(movedBeforeUp)).sig;
    await atomicWriteJson(path.join(movedBeforeUp, '.alexandria', `settings-state-${oldUnmatchedKey}.json`), {
      version: 1,
      settled: true,
      at: new Date(now).toISOString(),
    });
    await atomicWriteJson(path.join(movedBeforeUp, '.alexandria', `known-folders-${oldUnmatchedKey}.json`), {
      version: 1,
      sharedSeen: true,
      known: ['Box', 'Reading'],
      arrived: {
        ArrivedTop: {
          firstSeenAt: now - 5000,
          lastChangedAt: now - 1000,
          rulesSig: movedSig,
          snapshot: 'old-snap',
        },
      },
      knownFiles: ['Box/Item.md', 'Reading/Base.md'],
      arrivedFiles: {},
    });
    const srvMoved = await startServer({ archiveDir: movedBeforeUp, port: 0 });
    try {
      await reconcileSyncArchive(movedBeforeUp, { autoMerge: false, force: true });
      assert.equal(await isFolderAllowedForAgents(movedBeforeUp, 'ArrivedTop'), false, 'waiting folder stays held when moved before upgrade');
      assert.equal(await isNoteAllowedForAgents(movedBeforeUp, 'ArrivedTop/Item.md'), false);
    } finally {
      await srvMoved.close();
      closeNoteIndex(movedBeforeUp);
    }
  });

  await check('two separate installations on the same host and user count as two computers', async () => {
    const appDataA = path.join(root, 'install-A');
    const appDataB = path.join(root, 'install-B');
    const libA = path.join(root, 'SameHostLibA');
    const libB = path.join(root, 'SameHostLibB');
    const savedAppData = process.env.ALEXANDRIA_APP_DATA;

    try {
      process.env.ALEXANDRIA_APP_DATA = appDataA;
      await ensureArchiveLayout(libA);
      await atomicWriteFile(path.join(libA, 'memory', 'notes', 'Open', 'One.md'), '# One\n\nOpen note.\n', 'utf8');
      await atomicWriteFile(path.join(libA, 'memory', 'notes', 'Shut', 'Item.md'), '# Item\n\nClosed item.\n', 'utf8');
      await setFolderAgentAccess(libA, 'Shut', false);
      const srvA = await startServer({ archiveDir: libA, port: 0 });
      try {
        await reconcileSyncArchive(libA, { autoMerge: false, force: true });
        assert.equal(await hasOtherComputerMark(libA), false, 'single install sees no other computer');
        assert.equal(Boolean((await readPrivacyDoc(libA)).sharedNotesClosedOnce), false);
      } finally {
        await srvA.close();
        closeNoteIndex(libA);
      }

      // Copy library to install B (same OS, same hostname, same user, separate app data dir)
      await fs.cp(libA, libB, { recursive: true });
      process.env.ALEXANDRIA_APP_DATA = appDataB;
      const srvB = await startServer({ archiveDir: libB, port: 0 });
      try {
        await reconcileSyncArchive(libB, { autoMerge: false, force: true });
        assert.equal(await hasOtherComputerMark(libB), true, 'second install sees first install mark');
        assert.equal((await readPrivacyDoc(libB)).sharedNotesClosedOnce, true, 'shared default activates on second install');

        await atomicWriteFile(path.join(libB, 'memory', 'notes', 'ArriveB', 'Note.md'), '# Note\n\nArrived on B.\n', 'utf8');
        assert.equal(await isFolderAllowedForAgents(libB, 'ArriveB'), false, 'new external folder held on second install');
        assert.equal(await isNoteAllowedForAgents(libB, 'ArriveB/Note.md'), false);
      } finally {
        await srvB.close();
        closeNoteIndex(libB);
      }

      // Sync B's files back into A and reopen on install A
      await fs.cp(libB, libA, { recursive: true });
      process.env.ALEXANDRIA_APP_DATA = appDataA;
      const srvA2 = await startServer({ archiveDir: libA, port: 0 });
      try {
        await reconcileSyncArchive(libA, { autoMerge: false, force: true });
        assert.equal(await hasOtherComputerMark(libA), true, 'first install sees second install mark');
        assert.equal(await isFolderAllowedForAgents(libA, 'ArriveB'), false, 'new folder stays held back on first install');
      } finally {
        await srvA2.close();
        closeNoteIndex(libA);
      }
    } finally {
      process.env.ALEXANDRIA_APP_DATA = savedAppData;
    }
  });

  await check('reinstalling with a fresh app data folder keeps held folders, held files, and pending arrival state', async () => {
    const appDataFresh = path.join(root, 'install-reinstall');
    const libReinstall = path.join(root, 'ReinstallKeptLib');
    const libPending = path.join(root, 'OneDrive', 'ReinstallPendingLib');
    const savedAppData = process.env.ALEXANDRIA_APP_DATA;

    try {
      process.env.ALEXANDRIA_APP_DATA = appDataFresh;
      await ensureArchiveLayout(libReinstall);
      await atomicWriteFile(path.join(libReinstall, 'memory', 'notes', 'Reading', 'Base.md'), '# Base\n\nKnown open note.\n', 'utf8');
      await atomicWriteFile(path.join(libReinstall, 'memory', 'notes', 'Box', 'Closed.md'), '# Closed\n\nClosed folder note.\n', 'utf8');
      await setFolderAgentAccess(libReinstall, 'Box', false);
      await atomicWriteJson(path.join(libReinstall, '.alexandria', 'peers', 'other-mac.json'), {
        instanceId: 'darwin-other-4444-abc',
        machineId: 'darwin-other',
        computer: 'abcd1234567890ef',
        platform: 'darwin',
        pid: 4444,
        startedAt: new Date().toISOString(),
        heartbeatAt: new Date().toISOString(),
      });

      const srv1 = await startServer({ archiveDir: libReinstall, port: 0 });
      try {
        await reconcileSyncArchive(libReinstall, { autoMerge: false, force: true });
        await atomicWriteFile(path.join(libReinstall, 'memory', 'notes', 'Reading', 'HeldSub', 'Doc.md'), '# Doc\n\nWaiting subfolder.\n', 'utf8');
        await atomicWriteFile(path.join(libReinstall, 'memory', 'notes', 'Reading', 'HeldSingle.md'), '# Single\n\nWaiting file.\n', 'utf8');
        assert.equal(await isFolderAllowedForAgents(libReinstall, 'Reading/HeldSub'), false);
        assert.equal(await isNoteAllowedForAgents(libReinstall, 'Reading/HeldSingle.md'), false);
      } finally {
        await srv1.close();
        closeNoteIndex(libReinstall);
      }

      // Delete app data folder completely (reinstall) while keeping the library on disk
      await fs.rm(appDataFresh, { recursive: true, force: true });
      const srv2 = await startServer({ archiveDir: libReinstall, port: 0 });
      try {
        await reconcileSyncArchive(libReinstall, { autoMerge: false, force: true });
        assert.equal(await isFolderAllowedForAgents(libReinstall, 'Reading/HeldSub'), false, 'held subfolder stays held after reinstall');
        assert.equal(await isNoteAllowedForAgents(libReinstall, 'Reading/HeldSub/Doc.md'), false);
        assert.equal(await isNoteAllowedForAgents(libReinstall, 'Reading/HeldSingle.md'), false, 'held single file stays held after reinstall');
        assert.equal(await isNoteAllowedForAgents(libReinstall, 'Reading/Base.md'), true, 'known open note stays open after reinstall');
      } finally {
        await srv2.close();
        closeNoteIndex(libReinstall);
      }

      // Also verify an archive whose settings were still pending before reinstall stays pending even though index.db exists
      await ensureArchiveLayout(libPending);
      await atomicWriteFile(path.join(libPending, 'memory', 'notes', 'Note.md'), '# Note\n\nArriving note.\n', 'utf8');
      const srvP1 = await startServer({ archiveDir: libPending, port: 0 });
      try {
        clearSettingsPendingCache(libPending);
        assert.equal(await settingsPending(libPending), true, 'initially pending before reinstall');
      } finally {
        await srvP1.close();
        closeNoteIndex(libPending);
      }

      await fs.rm(appDataFresh, { recursive: true, force: true });
      const srvP2 = await startServer({ archiveDir: libPending, port: 0 });
      try {
        clearSettingsPendingCache(libPending);
        assert.equal(await settingsPending(libPending), true, 'remains pending after app data reset despite existing index.db');
      } finally {
        await srvP2.close();
        closeNoteIndex(libPending);
      }
    } finally {
      process.env.ALEXANDRIA_APP_DATA = savedAppData;
    }
  });

  await check('copied folder keeps copy closed while both exist, and moves opened settings when original goes', async () => {
    const splitDir = path.join(root, 'SplitCopyThenDelete');
    await ensureArchiveLayout(splitDir);
    const closedWords = '# Notes\n\nDistinctive folder content that stays closed under every name.\n';
    const openedWords = '# Opened\n\nOpened note inside the folder with its own distinct lines.\n';
    const subOpenedWords = '# SubOpened\n\nOpened subfolder note with its own distinct wording.\n';
    await atomicWriteFile(path.join(splitDir, 'memory', 'notes', 'Shut', 'item.md'), closedWords, 'utf8');
    await atomicWriteFile(path.join(splitDir, 'memory', 'notes', 'Shut', 'opened.md'), openedWords, 'utf8');
    await atomicWriteFile(path.join(splitDir, 'memory', 'notes', 'Shut', 'OpenSub', 'part.md'), subOpenedWords, 'utf8');
    await setFolderAgentAccess(splitDir, 'Shut', false);
    await setAllowance(splitDir, 'note:Shut/opened.md', true);
    await setAllowance(splitDir, 'note-folder:Shut/OpenSub', true);
    await learnNoteRules(splitDir);

    assert.equal(await isNoteAllowedForAgents(splitDir, 'Shut/item.md'), false);
    assert.equal(await isNoteAllowedForAgents(splitDir, 'Shut/opened.md'), true);
    assert.equal(await isNoteAllowedForAgents(splitDir, 'Shut/OpenSub/part.md'), true);

    // Step 1: Copy Shut/ -> Renamed/ while Shut/ remains on disk
    await fs.cp(
      path.join(splitDir, 'memory', 'notes', 'Shut'),
      path.join(splitDir, 'memory', 'notes', 'Renamed'),
      { recursive: true }
    );
    await learnNoteRules(splitDir);
    assert.equal(await isNoteAllowedForAgents(splitDir, 'Shut/opened.md'), true, 'original opened note stays open while both exist');
    assert.equal(await isNoteAllowedForAgents(splitDir, 'Shut/OpenSub/part.md'), true, 'original opened subfolder stays open while both exist');
    assert.equal(await isNoteAllowedForAgents(splitDir, 'Renamed/opened.md'), false, 'copied note stays closed while both exist');
    assert.equal(await isNoteAllowedForAgents(splitDir, 'Renamed/OpenSub/part.md'), false, 'copied subfolder stays closed while both exist');
    assert.equal(await isNoteAllowedForAgents(splitDir, 'Renamed/item.md'), false, 'copied closed note stays closed');

    // Step 2: Original Shut/ is removed later; Renamed/ is what remains
    await fs.rm(path.join(splitDir, 'memory', 'notes', 'Shut'), { recursive: true, force: true });
    await learnNoteRules(splitDir);
    assert.equal(await isNoteAllowedForAgents(splitDir, 'Renamed/opened.md'), true, 'opened note setting moves to surviving copy');
    assert.equal(await isNoteAllowedForAgents(splitDir, 'Renamed/OpenSub/part.md'), true, 'opened subfolder setting moves to surviving copy');
    assert.equal(await isNoteAllowedForAgents(splitDir, 'Renamed/item.md'), false, 'closed note in surviving copy stays closed');

    // Step 3: Later a different note is written at Shut/opened.md -> must stay closed (no stale allow rule)
    await atomicWriteFile(
      path.join(splitDir, 'memory', 'notes', 'Shut', 'opened.md'),
      '# Different\n\nCompletely different text written later at the former path.\n',
      'utf8'
    );
    assert.equal(await isNoteAllowedForAgents(splitDir, 'Shut/opened.md'), false, 'different note at former path stays closed');

    // Step 4: If copied opened.md is overwritten with closed content before the original goes,
    // the allow rule is dropped and never opens the overwritten file.
    const tamperDir = path.join(root, 'SplitCopyTampered');
    await ensureArchiveLayout(tamperDir);
    await atomicWriteFile(path.join(tamperDir, 'memory', 'notes', 'Box', 'inner.md'), closedWords, 'utf8');
    await atomicWriteFile(path.join(tamperDir, 'memory', 'notes', 'Box', 'open.md'), openedWords, 'utf8');
    await setFolderAgentAccess(tamperDir, 'Box', false);
    await setAllowance(tamperDir, 'note:Box/open.md', true);
    await learnNoteRules(tamperDir);

    await fs.cp(
      path.join(tamperDir, 'memory', 'notes', 'Box'),
      path.join(tamperDir, 'memory', 'notes', 'BoxNext'),
      { recursive: true }
    );
    await learnNoteRules(tamperDir);
    await atomicWriteFile(path.join(tamperDir, 'memory', 'notes', 'BoxNext', 'open.md'), closedWords, 'utf8');
    await fs.rm(path.join(tamperDir, 'memory', 'notes', 'Box'), { recursive: true, force: true });
    await learnNoteRules(tamperDir);
    assert.equal(await isNoteAllowedForAgents(tamperDir, 'BoxNext/open.md'), false, 'overwritten copy does not inherit allow rule');
    await atomicWriteFile(
      path.join(tamperDir, 'memory', 'notes', 'Box', 'open.md'),
      '# Later\n\nDifferent text at former path after tamper.\n',
      'utf8'
    );
    assert.equal(await isNoteAllowedForAgents(tamperDir, 'Box/open.md'), false, 'stale allow rule dropped from former path');
  });

  await check('open folders and root notes written from outside stay open across second install, reinstall, and moved upgrade', async () => {
    const savedAppData = process.env.ALEXANDRIA_APP_DATA;
    try {
      // (i) One computer starts empty, external Open/o.md, root.md, Shut/a.md added later, then copied to second install
      const appDataA = path.join(root, 'ext-open-A');
      const appDataB = path.join(root, 'ext-open-B');
      const libA = path.join(root, 'ExtOpenLibA');
      const libB = path.join(root, 'ExtOpenLibB');
      process.env.ALEXANDRIA_APP_DATA = appDataA;
      await ensureArchiveLayout(libA);
      const srvA0 = await startServer({ archiveDir: libA, port: 0 });
      try {
        await reconcileSyncArchive(libA, { autoMerge: false, force: true });
      } finally {
        await srvA0.close();
        closeNoteIndex(libA);
      }

      // Written from outside after first start
      await atomicWriteFile(path.join(libA, 'memory', 'notes', 'Shut', 'a.md'), '# A\n\nClosed folder note.\n', 'utf8');
      await atomicWriteFile(path.join(libA, 'memory', 'notes', 'Open', 'o.md'), '# O\n\nOpen folder note.\n', 'utf8');
      await atomicWriteFile(path.join(libA, 'memory', 'notes', 'root.md'), '# Root\n\nRoot level note.\n', 'utf8');
      await setFolderAgentAccess(libA, 'Shut', false);
      assert.equal(await isNoteAllowedForAgents(libA, 'Open/o.md'), true);
      assert.equal(await isNoteAllowedForAgents(libA, 'root.md'), true);
      assert.equal(await isNoteAllowedForAgents(libA, 'Shut/a.md'), false);

      // Copy to second app data folder
      await fs.cp(libA, libB, { recursive: true });
      process.env.ALEXANDRIA_APP_DATA = appDataB;
      const srvB = await startServer({ archiveDir: libB, port: 0 });
      try {
        await reconcileSyncArchive(libB, { autoMerge: false, force: true });
        assert.equal(await isNoteAllowedForAgents(libB, 'Open/o.md'), true, 'Open/o.md stays open on second install');
        assert.equal(await isNoteAllowedForAgents(libB, 'root.md'), true, 'root.md stays open on second install');
        assert.equal(await isNoteAllowedForAgents(libB, 'Shut/a.md'), false, 'Shut/a.md stays closed on second install');
        // Anything arriving afterwards is still held
        await atomicWriteFile(path.join(libB, 'memory', 'notes', 'ArrivedAfter', 'n.md'), '# Later\n\nArrived after.\n', 'utf8');
        assert.equal(await isFolderAllowedForAgents(libB, 'ArrivedAfter'), false, 'folder arriving afterwards is held');
      } finally {
        await srvB.close();
        closeNoteIndex(libB);
      }

      // Copy back to A -> root.md (explicitly allowed) stays open, Shut/a.md stays closed,
      // and Open/o.md (written externally after A's first start) waits safely on first sharing.
      await fs.cp(libB, libA, { recursive: true });
      process.env.ALEXANDRIA_APP_DATA = appDataA;
      const srvA1 = await startServer({ archiveDir: libA, port: 0 });
      try {
        await reconcileSyncArchive(libA, { autoMerge: false, force: true });
        assert.equal(await isNoteAllowedForAgents(libA, 'Open/o.md'), false, 'Open/o.md unseen by A waits safely on first sharing');
        assert.equal(await isNoteAllowedForAgents(libA, 'root.md'), true, 'root.md stays open back on first install');
        assert.equal(await isNoteAllowedForAgents(libA, 'Shut/a.md'), false, 'Shut/a.md stays closed back on first install');
      } finally {
        await srvA1.close();
        closeNoteIndex(libA);
      }

      // (ii) Deleted app data folder (reinstall) on a single computer with external notes + a held folder
      const appDataRe = path.join(root, 'ext-open-reinstall');
      const libRe = path.join(root, 'ExtOpenReinstall');
      process.env.ALEXANDRIA_APP_DATA = appDataRe;
      await ensureArchiveLayout(libRe);
      const srvRe0 = await startServer({ archiveDir: libRe, port: 0 });
      try {
        await reconcileSyncArchive(libRe, { autoMerge: false, force: true });
      } finally {
        await srvRe0.close();
        closeNoteIndex(libRe);
      }
      await atomicWriteFile(path.join(libRe, 'memory', 'notes', 'Shut', 'a.md'), '# A\n\nClosed.\n', 'utf8');
      await atomicWriteFile(path.join(libRe, 'memory', 'notes', 'Open', 'o.md'), '# O\n\nOpen.\n', 'utf8');
      await atomicWriteFile(path.join(libRe, 'memory', 'notes', 'root.md'), '# Root\n\nRoot.\n', 'utf8');
      await setFolderAgentAccess(libRe, 'Shut', false);
      await fs.rm(appDataRe, { recursive: true, force: true });

      const srvRe1 = await startServer({ archiveDir: libRe, port: 0 });
      try {
        await reconcileSyncArchive(libRe, { autoMerge: false, force: true });
        assert.equal(await isNoteAllowedForAgents(libRe, 'Open/o.md'), true, 'Open/o.md stays open after app data reset');
        assert.equal(await isNoteAllowedForAgents(libRe, 'root.md'), true, 'root.md stays open after app data reset');
        assert.equal(await isNoteAllowedForAgents(libRe, 'Shut/a.md'), false, 'Shut/a.md stays closed after app data reset');
      } finally {
        await srvRe1.close();
        closeNoteIndex(libRe);
      }

      // (iii) Library used by a path-keyed build, external notes written after start, moved, then updated
      const appDataMv = path.join(root, 'ext-open-moved');
      const libOldPath = path.join(root, 'TrialNextOldPath');
      const libNewPath = path.join(root, 'TrialNextNewPath');
      process.env.ALEXANDRIA_APP_DATA = appDataMv;
      await ensureArchiveLayout(libOldPath);
      await atomicWriteFile(path.join(libOldPath, 'memory', 'notes', 'Shut', 'a.md'), '# A\n\nClosed.\n', 'utf8');
      await atomicWriteFile(path.join(libOldPath, 'memory', 'notes', 'Open', 'o.md'), '# O\n\nOpen.\n', 'utf8');
      await atomicWriteFile(path.join(libOldPath, 'memory', 'notes', 'root.md'), '# Root\n\nRoot.\n', 'utf8');
      await atomicWriteFile(path.join(libOldPath, 'memory', 'notes', 'Open', 'Waiting', 'h.md'), '# H\n\nHeld.\n', 'utf8');
      await setFolderAgentAccess(libOldPath, 'Shut', false);
      const oldLegacyKey = legacyLocalMarkerKey(libOldPath);
      const mvSig = (await inspectRulesSig(libOldPath)).sig;
      const nowMs = Date.now();
      await atomicWriteJson(path.join(libOldPath, '.alexandria', `settings-state-${oldLegacyKey}.json`), {
        version: 1,
        settled: true,
        at: new Date(nowMs).toISOString(),
      });
      // Simulate path-keyed known-folders written at initial empty start (missing Open and root.md), plus a held subfolder
      await atomicWriteJson(path.join(libOldPath, '.alexandria', `known-folders-${oldLegacyKey}.json`), {
        version: 1,
        sharedSeen: true,
        known: [],
        arrived: {
          'Open/Waiting': {
            firstSeenAt: nowMs - 4000,
            lastChangedAt: nowMs - 1000,
            rulesSig: mvSig,
            snapshot: 'snap',
          },
        },
        knownFiles: [],
        arrivedFiles: {},
      });
      await fs.rename(libOldPath, libNewPath);

      const srvMv = await startServer({ archiveDir: libNewPath, port: 0 });
      try {
        await reconcileSyncArchive(libNewPath, { autoMerge: false, force: true });
        assert.equal(await isNoteAllowedForAgents(libNewPath, 'Open/o.md'), true, 'Open/o.md stays open after move + update');
        assert.equal(await isNoteAllowedForAgents(libNewPath, 'root.md'), true, 'root.md stays open after move + update');
        assert.equal(await isNoteAllowedForAgents(libNewPath, 'Shut/a.md'), false, 'Shut/a.md stays closed after move + update');
        assert.equal(await isFolderAllowedForAgents(libNewPath, 'Open/Waiting'), false, 'held subfolder stays held after move + update');
      } finally {
        await srvMv.close();
        closeNoteIndex(libNewPath);
      }
    } finally {
      process.env.ALEXANDRIA_APP_DATA = savedAppData;
    }
  });

  await check('unwritable app data folder writes no marker files and does not mark a single computer as shared', async () => {
    const savedAppData = process.env.ALEXANDRIA_APP_DATA;
    const blockingFile = path.join(root, 'not-a-directory');
    const libUnw = path.join(root, 'UnwritableAppDataLib');
    try {
      await atomicWriteFile(blockingFile, 'blocker\n', 'utf8');
      process.env.ALEXANDRIA_APP_DATA = blockingFile;
      await ensureArchiveLayout(libUnw);
      await atomicWriteFile(path.join(libUnw, 'memory', 'notes', 'Open', 'One.md'), '# One\n\nOpen.\n', 'utf8');
      await atomicWriteFile(path.join(libUnw, 'memory', 'notes', 'Shut', 'Item.md'), '# Item\n\nClosed.\n', 'utf8');
      await setFolderAgentAccess(libUnw, 'Shut', false);

      for (let run = 0; run < 2; run += 1) {
        const srvU = await startServer({ archiveDir: libUnw, port: 0 });
        try {
          await reconcileSyncArchive(libUnw, { autoMerge: false, force: true });
          assert.equal(await hasOtherComputerMark(libUnw), false, `run ${run}: single computer stays single-computer`);
          assert.equal(Boolean((await readPrivacyDoc(libUnw)).sharedNotesClosedOnce), false);
          assert.equal(await isNoteAllowedForAgents(libUnw, 'Open/One.md'), true);
          assert.equal(await isNoteAllowedForAgents(libUnw, 'Shut/Item.md'), false);
        } finally {
          await srvU.close();
          closeNoteIndex(libUnw);
        }
      }

      const alexFiles = await fs.readdir(path.join(libUnw, '.alexandria')).catch(() => []);
      assert.deepEqual(
        alexFiles.filter((n) => n.startsWith('settings-state-') || n.startsWith('known-folders-')),
        [],
        'no marker files left behind when app data folder cannot be written'
      );

      // On a shared library with an existing shared list, an unwritable app data start still
      // holds folders that arrived while the app was closed (and keeps already-known folders open).
      const sharedUnw = path.join(root, 'UnwritableSharedLib');
      await ensureArchiveLayout(sharedUnw);
      await atomicWriteFile(path.join(sharedUnw, 'memory', 'notes', 'Open', 'o.md'), '# O\n\nKnown open.\n', 'utf8');
      await atomicWriteFile(path.join(sharedUnw, 'memory', 'notes', 'Shut', 'a.md'), '# A\n\nClosed.\n', 'utf8');
      await setFolderAgentAccess(sharedUnw, 'Shut', false);
      await atomicWriteJson(path.join(sharedUnw, '.alexandria', 'settings-state-otherpc11111111.json'), {
        version: 1,
        settled: true,
        at: new Date().toISOString(),
      });
      await atomicWriteJson(path.join(sharedUnw, '.alexandria', 'known-folders-otherpc11111111.json'), {
        version: 1,
        sharedSeen: true,
        known: ['Open', 'Shut'],
        arrived: {},
        knownFiles: ['Open/o.md', 'Shut/a.md'],
        arrivedFiles: {},
      });
      // Arrives while the app is closed
      await atomicWriteFile(path.join(sharedUnw, 'memory', 'notes', 'Open', 'ArrivedWhileClosed', 'n.md'), '# N\n\nArrived closed.\n', 'utf8');

      const srvSU = await startServer({ archiveDir: sharedUnw, port: 0 });
      try {
        await reconcileSyncArchive(sharedUnw, { autoMerge: false, force: true });
        assert.equal(await isFolderAllowedForAgents(sharedUnw, 'Open/ArrivedWhileClosed'), false, 'arrived while closed stays held with unwritable app data');
        assert.equal(await isNoteAllowedForAgents(sharedUnw, 'Open/ArrivedWhileClosed/n.md'), false);
        assert.equal(await isNoteAllowedForAgents(sharedUnw, 'Shut/a.md'), false, 'closed note stays closed');
      } finally {
        await srvSU.close();
        closeNoteIndex(sharedUnw);
      }
    } finally {
      process.env.ALEXANDRIA_APP_DATA = savedAppData;
    }
  });

  await check('new install after an upgrade keeps union of waiting items across legacy and newer markers', async () => {
    const savedAppData = process.env.ALEXANDRIA_APP_DATA;
    const appDataUp = path.join(root, 'upgrade-then-reinstall');
    const upThenRe = path.join(root, 'UpgradeThenHoldThenReinstall');
    try {
      process.env.ALEXANDRIA_APP_DATA = appDataUp;
      await ensureArchiveLayout(upThenRe);
      await atomicWriteFile(path.join(upThenRe, 'memory', 'notes', 'Shut', 'a.md'), '# A\n\nClosed.\n', 'utf8');
      await atomicWriteFile(path.join(upThenRe, 'memory', 'notes', 'Open', 'o.md'), '# O\n\nOpen.\n', 'utf8');
      await setFolderAgentAccess(upThenRe, 'Shut', false);

      // Simulate path-keyed files from an earlier build (with empty arrived)
      const legacyKey = legacyLocalMarkerKey(upThenRe);
      const oldTime = new Date(Date.now() - 10_000);
      const legSettings = path.join(upThenRe, '.alexandria', `settings-state-${legacyKey}.json`);
      const legFolders = path.join(upThenRe, '.alexandria', `known-folders-${legacyKey}.json`);
      await atomicWriteJson(legSettings, { version: 1, settled: true, at: oldTime.toISOString() });
      await atomicWriteJson(legFolders, {
        version: 1,
        sharedSeen: false,
        known: ['Open', 'Shut'],
        arrived: {},
        knownFiles: ['Open/o.md', 'Shut/a.md'],
        arrivedFiles: {},
      });
      await fs.utimes(legFolders, oldTime, oldTime);

      // Step 1: Upgrade (start head once)
      const srv1 = await startServer({ archiveDir: upThenRe, port: 0 });
      try {
        await reconcileSyncArchive(upThenRe, { autoMerge: false, force: true });
      } finally {
        await srv1.close();
        closeNoteIndex(upThenRe);
      }

      // Step 2: Add another computer's mark, start, then write Open/arrive/n.md and Open/new.md from outside
      await atomicWriteJson(path.join(upThenRe, '.alexandria', 'settings-state-aaaaaaaaaaaaaaaa.json'), {
        version: 1,
        settled: true,
        at: new Date().toISOString(),
      });
      const srv2 = await startServer({ archiveDir: upThenRe, port: 0 });
      try {
        await reconcileSyncArchive(upThenRe, { autoMerge: false, force: true });
      } finally {
        await srv2.close();
        closeNoteIndex(upThenRe);
      }

      await atomicWriteFile(path.join(upThenRe, 'memory', 'notes', 'Open', 'arrive', 'n.md'), '# N\n\nArrived folder.\n', 'utf8');
      await atomicWriteFile(path.join(upThenRe, 'memory', 'notes', 'Open', 'new.md'), '# New\n\nArrived file.\n', 'utf8');
      const srv3 = await startServer({ archiveDir: upThenRe, port: 0 });
      try {
        await reconcileSyncArchive(upThenRe, { autoMerge: false, force: true });
        assert.equal(await isNoteAllowedForAgents(upThenRe, 'Open/arrive/n.md'), false, 'arrived subfolder held before app data reset');
        assert.equal(await isNoteAllowedForAgents(upThenRe, 'Open/new.md'), false, 'arrived file held before app data reset');
      } finally {
        await srv3.close();
        closeNoteIndex(upThenRe);
      }

      // Step 3: Delete app data folder (new install) -> both must stay held even though legacy marker is empty
      await fs.rm(appDataUp, { recursive: true, force: true });
      const srv4 = await startServer({ archiveDir: upThenRe, port: 0 });
      try {
        await reconcileSyncArchive(upThenRe, { autoMerge: false, force: true });
        assert.equal(await isNoteAllowedForAgents(upThenRe, 'Open/arrive/n.md'), false, 'arrived subfolder stays held after new app data');
        assert.equal(await isNoteAllowedForAgents(upThenRe, 'Open/new.md'), false, 'arrived file stays held after new app data');
        assert.equal(await isNoteAllowedForAgents(upThenRe, 'Open/o.md'), true, 'existing open note stays open');
        assert.equal(await isNoteAllowedForAgents(upThenRe, 'Shut/a.md'), false, 'closed note stays closed');
      } finally {
        await srv4.close();
        closeNoteIndex(upThenRe);
      }
    } finally {
      process.env.ALEXANDRIA_APP_DATA = savedAppData;
    }
  });

  await check('another installation knowing a path does not release a waiting item when this installation starts anew', async () => {
    const savedAppData = process.env.ALEXANDRIA_APP_DATA;
    const appDataA = path.join(root, 'fourth-install-A');
    const appDataB = path.join(root, 'fourth-install-B');
    const libA = path.join(root, 'FourthLibA');
    const libB = path.join(root, 'FourthLibB');
    try {
      // 1. Library A with Shut/ closed and Open/o.md, with another computer's mark; start, copy to B.
      process.env.ALEXANDRIA_APP_DATA = appDataA;
      await ensureArchiveLayout(libA);
      await atomicWriteFile(path.join(libA, 'memory', 'notes', 'Shut', 'a.md'), '# A\n\nClosed.\n', 'utf8');
      await atomicWriteFile(path.join(libA, 'memory', 'notes', 'Open', 'o.md'), '# O\n\nOpen.\n', 'utf8');
      await setFolderAgentAccess(libA, 'Shut', false);
      await atomicWriteJson(path.join(libA, '.alexandria', 'settings-state-bbbbbbbbbbbbbbbb.json'), {
        version: 1,
        settled: true,
        at: new Date().toISOString(),
      });
      const srvA0 = await startServer({ archiveDir: libA, port: 0 });
      try {
        await reconcileSyncArchive(libA, { autoMerge: false, force: true });
      } finally {
        await srvA0.close();
        closeNoteIndex(libA);
      }

      await fs.cp(libA, libB, { recursive: true });

      // 2. On B, create Open/arrive/n.md and Open/new.md through the app, and close both on B.
      process.env.ALEXANDRIA_APP_DATA = appDataB;
      const srvB = await startServer({ archiveDir: libB, port: 0 });
      let bKey = '';
      try {
        const apiB = makeClient(srvB);
        bKey = localComputerKey();
        const mkSub = await apiB('POST', '/api/notes/file', { path: 'Open/arrive/n.md', content: '# N\n\nCreated on B.\n' });
        assert.equal(mkSub.status, 201);
        const mkFile = await apiB('POST', '/api/notes/file', { path: 'Open/new.md', content: '# New\n\nCreated on B.\n' });
        assert.equal(mkFile.status, 201);
        await setFolderAgentAccess(libB, 'Open/arrive', false);
        await setEntityAgentAccess(libB, [{ ref: 'note:Open/new.md', kind: 'linked-note', label: 'Open/new.md', allowAgents: false }]);
      } finally {
        await srvB.close();
        closeNoteIndex(libB);
      }

      // 3. Sync only the two notes (not privacy/) from B to A. Start A: both held.
      process.env.ALEXANDRIA_APP_DATA = appDataA;
      await fs.mkdir(path.join(libA, 'memory', 'notes', 'Open', 'arrive'), { recursive: true });
      await fs.copyFile(path.join(libB, 'memory', 'notes', 'Open', 'arrive', 'n.md'), path.join(libA, 'memory', 'notes', 'Open', 'arrive', 'n.md'));
      await fs.copyFile(path.join(libB, 'memory', 'notes', 'Open', 'new.md'), path.join(libA, 'memory', 'notes', 'Open', 'new.md'));
      const srvA1 = await startServer({ archiveDir: libA, port: 0 });
      try {
        await reconcileSyncArchive(libA, { autoMerge: false, force: true });
        assert.equal(await isNoteAllowedForAgents(libA, 'Open/arrive/n.md'), false, 'arrived subfolder held on A');
        assert.equal(await isNoteAllowedForAgents(libA, 'Open/new.md'), false, 'arrived file held on A');
      } finally {
        await srvA1.close();
        closeNoteIndex(libA);
      }

      // 4. Copy B's known-folders-<B>.json (which lists both as known) into A.
      const bKnownFile = `known-folders-${bKey}.json`;
      await fs.copyFile(path.join(libB, '.alexandria', bKnownFile), path.join(libA, '.alexandria', bKnownFile));
      const srvA2 = await startServer({ archiveDir: libA, port: 0 });
      try {
        assert.equal(await isNoteAllowedForAgents(libA, 'Open/arrive/n.md'), false, 'still held on A with B list present');
        assert.equal(await isNoteAllowedForAgents(libA, 'Open/new.md'), false, 'still held on A with B list present');
      } finally {
        await srvA2.close();
        closeNoteIndex(libA);
      }

      // 5. Delete A's app data folder and start anew: both must stay held!
      await fs.rm(appDataA, { recursive: true, force: true });
      const srvA3 = await startServer({ archiveDir: libA, port: 0 });
      try {
        await reconcileSyncArchive(libA, { autoMerge: false, force: true });
        assert.equal(await isNoteAllowedForAgents(libA, 'Open/arrive/n.md'), false, 'arrived subfolder stays held after A starts anew');
        assert.equal(await isNoteAllowedForAgents(libA, 'Open/new.md'), false, 'arrived file stays held after A starts anew');
        assert.equal(await isNoteAllowedForAgents(libA, 'Open/o.md'), true, 'existing open note stays open');
      } finally {
        await srvA3.close();
        closeNoteIndex(libA);
      }
    } finally {
      process.env.ALEXANDRIA_APP_DATA = savedAppData;
    }
  });

  await check('unwritable app data keeps held and newly written files inside an open folder waiting', async () => {
    const savedAppData = process.env.ALEXANDRIA_APP_DATA;
    const appDataOk = path.join(root, 'UnwritableFileHoldAppOk');
    const blockerFile = path.join(root, 'UnwritableFileHoldBlocker');
    const unwritableAppData = path.join(blockerFile, 'sub');
    const lib = path.join(root, 'UnwritableFileHoldLib');
    try {
      await fs.mkdir(appDataOk, { recursive: true });
      await atomicWriteFile(blockerFile, 'not a directory\n', 'utf8');
      process.env.ALEXANDRIA_APP_DATA = appDataOk;

      await ensureArchiveLayout(lib);
      await atomicWriteFile(path.join(lib, 'memory', 'notes', 'Shut', 'a.md'), '# A\n\nShut.\n', 'utf8');
      await atomicWriteFile(path.join(lib, 'memory', 'notes', 'Open', 'o.md'), '# O\n\nOpen.\n', 'utf8');
      await setFolderAgentAccess(lib, 'Shut', false);
      await atomicWriteJson(path.join(lib, '.alexandria', 'settings-state-cccccccccccccccc.json'), {
        version: 1,
        settled: true,
        at: new Date().toISOString(),
      });

      const srv1 = await startServer({ archiveDir: lib, port: 0 });
      try {
        await reconcileSyncArchive(lib, { autoMerge: false, force: true });
      } finally {
        await srv1.close();
        closeNoteIndex(lib);
      }

      // Write Open/new.md from outside; start with writable app data: held.
      await atomicWriteFile(path.join(lib, 'memory', 'notes', 'Open', 'new.md'), '# New\n\nHeld file.\n', 'utf8');
      const srv2 = await startServer({ archiveDir: lib, port: 0 });
      try {
        await reconcileSyncArchive(lib, { autoMerge: false, force: true });
        assert.equal(await isNoteAllowedForAgents(lib, 'Open/new.md'), false, 'arrived file held before unwritable start');
      } finally {
        await srv2.close();
        closeNoteIndex(lib);
      }

      // Switch to unwritable app data and also write Open/later.md while closed: both must stay held!
      process.env.ALEXANDRIA_APP_DATA = unwritableAppData;
      await atomicWriteFile(path.join(lib, 'memory', 'notes', 'Open', 'later.md'), '# Later\n\nWritten while closed.\n', 'utf8');
      const srv3 = await startServer({ archiveDir: lib, port: 0 });
      try {
        await reconcileSyncArchive(lib, { autoMerge: false, force: true });
        assert.equal(await isNoteAllowedForAgents(lib, 'Open/new.md'), false, 'already-held file stays held with unwritable app data');
        assert.equal(await isNoteAllowedForAgents(lib, 'Open/later.md'), false, 'file written while closed stays held with unwritable app data');
      } finally {
        await srv3.close();
        closeNoteIndex(lib);
      }
    } finally {
      process.env.ALEXANDRIA_APP_DATA = savedAppData;
    }
  });

  await check('first sharing while new folders and files arrive together keeps all newly arrived paths waiting', async () => {
    const savedAppData = process.env.ALEXANDRIA_APP_DATA;
    const appDataFirst = path.join(root, 'FirstShareArrivalApp');
    const lib = path.join(root, 'FirstShareArrivalLib');
    try {
      await fs.mkdir(appDataFirst, { recursive: true });
      process.env.ALEXANDRIA_APP_DATA = appDataFirst;

      await ensureArchiveLayout(lib);
      await atomicWriteFile(path.join(lib, 'memory', 'notes', 'Shut', 'a.md'), '# A\n\nShut.\n', 'utf8');
      await atomicWriteFile(path.join(lib, 'memory', 'notes', 'Open', 'o.md'), '# O\n\nExisting open note.\n', 'utf8');
      await setFolderAgentAccess(lib, 'Shut', false);

      // Start as a single-computer library (not shared yet).
      const srv1 = await startServer({ archiveDir: lib, port: 0 });
      try {
        await reconcileSyncArchive(lib, { autoMerge: false, force: true });
        assert.equal(await isNoteAllowedForAgents(lib, 'Open/o.md'), true);
        assert.equal(await isNoteAllowedForAgents(lib, 'Shut/a.md'), false);
      } finally {
        await srv1.close();
        closeNoteIndex(lib);
      }

      // Another computer's mark arrives together with new folders and files before its settings.
      await atomicWriteJson(path.join(lib, '.alexandria', 'settings-state-aaaaaaaaaaaaaaaa.json'), {
        version: 1,
        settled: true,
        at: new Date().toISOString(),
      });
      await atomicWriteFile(path.join(lib, 'memory', 'notes', 'Open', 'arr', 'n.md'), '# Arr\n\nArrived folder note.\n', 'utf8');
      await atomicWriteFile(path.join(lib, 'memory', 'notes', 'Open', 'new.md'), '# New\n\nArrived file.\n', 'utf8');
      await atomicWriteFile(path.join(lib, 'memory', 'notes', 'root.md'), '# Root\n\nArrived root note.\n', 'utf8');

      const srv2 = await startServer({ archiveDir: lib, port: 0 });
      try {
        await reconcileSyncArchive(lib, { autoMerge: false, force: true });
        assert.equal(await isNoteAllowedForAgents(lib, 'Open/arr/n.md'), false, 'arrived subfolder stays waiting on first sharing');
        assert.equal(await isNoteAllowedForAgents(lib, 'Open/new.md'), false, 'arrived file stays waiting on first sharing');
        assert.equal(await isNoteAllowedForAgents(lib, 'root.md'), false, 'arrived root note stays waiting on first sharing');
        assert.equal(await isNoteAllowedForAgents(lib, 'Open/o.md'), true, 'existing open note stays open');
        assert.equal(await isNoteAllowedForAgents(lib, 'Shut/a.md'), false, 'closed note stays closed');
      } finally {
        await srv2.close();
        closeNoteIndex(lib);
      }
    } finally {
      process.env.ALEXANDRIA_APP_DATA = savedAppData;
    }
  });

  await check('restoring a single-computer backup elsewhere (or rebuilding .alexandria/) on the same computer stays single-computer; on a second computer or with an unknown history tag it stays careful', async () => {
    const savedAppData = process.env.ALEXANDRIA_APP_DATA;
    const appDataOne = path.join(root, 'RestoreAppOne');
    const appDataTwo = path.join(root, 'RestoreAppTwo');
    const origDir = path.join(root, 'RestoreOrig');
    const restoredSameDir = path.join(root, 'RestoreElsewhereSamePC');
    const restoredOtherDir = path.join(root, 'RestoreElsewhereOtherPC');
    const legacyRestoredDir = path.join(root, 'RestoreLegacyTag');
    const backupZip = path.join(root, 'single-backup.zip');
    try {
      await fs.mkdir(appDataOne, { recursive: true });
      await fs.mkdir(appDataTwo, { recursive: true });
      process.env.ALEXANDRIA_APP_DATA = appDataOne;

      await ensureArchiveLayout(origDir);
      await atomicWriteFile(path.join(origDir, 'memory', 'notes', 'Open', 'One.md'), '# One\n\nOpen note.\n', 'utf8');
      await atomicWriteFile(path.join(origDir, 'memory', 'notes', 'Shut', 'Secret.md'), '# Secret\n\nClosed note.\n', 'utf8');
      await setFolderAgentAccess(origDir, 'Shut', false);

      // Ordinary single-computer history: a daily snapshot and a rename log on this computer.
      const tagOne = await getMachineHistoryTag(origDir);
      assert.equal(tagOne, localHistoryTag(), 'history tag derives from this computer id');
      await captureArchiveSnapshot(origDir, { auto: true, day: '2026-12-30' });
      await wasRenamed(origDir, tagOne, 'memory/notes/Open/Old.md', 'memory/notes/Open/One.md', { day: '2026-12-30' });

      const srvOrig = await startServer({ archiveDir: origDir, port: 0 });
      try {
        await reconcileSyncArchive(origDir, { autoMerge: false, force: true });
        assert.equal(await hasOtherComputerMark(origDir), false, 'original single-computer archive is not shared');
        assert.equal(Boolean((await readPrivacyDoc(origDir)).sharedNotesClosedOnce), false);
      } finally {
        await srvOrig.close();
        closeNoteIndex(origDir);
      }

      // Back up the archive (excludes .alexandria/, includes history/days/ and history/renamed/).
      await createArchiveBackup(origDir, { destPath: backupZip, includeHistory: true });

      // 1. Restore elsewhere on the SAME computer.
      await ensureArchiveLayout(restoredSameDir);
      await restoreArchiveBackup(restoredSameDir, backupZip);
      assert.equal(await hasOtherComputerMark(restoredSameDir), false, 'restored archive stays single-computer before opening');
      const tagAfter = await getMachineHistoryTag(restoredSameDir);
      assert.equal(tagAfter, tagOne, 'restored archive on same computer keeps the same history tag');
      await captureArchiveSnapshot(restoredSameDir, { auto: true, day: '2026-12-31' });

      const srvSame = await startServer({ archiveDir: restoredSameDir, port: 0 });
      try {
        await reconcileSyncArchive(restoredSameDir, { autoMerge: false, force: true });
        assert.equal(await hasOtherComputerMark(restoredSameDir), false, 'restored archive stays single-computer after new snapshot');
        assert.equal(Boolean((await readPrivacyDoc(restoredSameDir)).sharedNotesClosedOnce), false, 'sharedNotesClosedOnce stays false on same-computer restore');
        await atomicWriteFile(path.join(restoredSameDir, 'memory', 'notes', 'MadeOutside', 'Note.md'), '# Outside\n\nOpen.\n', 'utf8');
        assert.equal(await isFolderAllowedForAgents(restoredSameDir, 'MadeOutside'), true, 'new external folder stays open after same-computer restore');
        assert.equal(await isNoteAllowedForAgents(restoredSameDir, 'Shut/Secret.md'), false, 'closed folder stays closed after same-computer restore');
      } finally {
        await srvSame.close();
        closeNoteIndex(restoredSameDir);
      }

      // Rebuilding .alexandria/ cache on the same computer also keeps it single-computer.
      await fs.rm(path.join(restoredSameDir, '.alexandria'), { recursive: true, force: true });
      assert.equal(await hasOtherComputerMark(restoredSameDir), false, 'rebuilding .alexandria/ stays single-computer');

      // 2. Restore that same backup on a SECOND computer -> immediately treated as shared (fail-closed).
      process.env.ALEXANDRIA_APP_DATA = appDataTwo;
      await ensureArchiveLayout(restoredOtherDir);
      await restoreArchiveBackup(restoredOtherDir, backupZip);
      assert.equal(await hasOtherComputerMark(restoredOtherDir), true, 'backup restored on second computer sees first computer history mark');
      const srvOther = await startServer({ archiveDir: restoredOtherDir, port: 0 });
      try {
        await reconcileSyncArchive(restoredOtherDir, { autoMerge: false, force: true });
        assert.equal((await readPrivacyDoc(restoredOtherDir)).sharedNotesClosedOnce, true, 'second computer activates shared default');
        await atomicWriteFile(path.join(restoredOtherDir, 'memory', 'notes', 'ExternalOnTwo', 'Note.md'), '# External\n\nHeld.\n', 'utf8');
        assert.equal(await isFolderAllowedForAgents(restoredOtherDir, 'ExternalOnTwo'), false, 'new external folder starts closed on second computer');
      } finally {
        await srvOther.close();
        closeNoteIndex(restoredOtherDir);
      }

      // 3. Restored archive with an unrecognisable legacy random history tag -> cannot be told, stays careful.
      process.env.ALEXANDRIA_APP_DATA = appDataOne;
      await ensureArchiveLayout(legacyRestoredDir);
      await atomicWriteFile(path.join(legacyRestoredDir, 'memory', 'notes', 'Shut', 'Secret.md'), '# Secret\n\nClosed.\n', 'utf8');
      await setFolderAgentAccess(legacyRestoredDir, 'Shut', false);
      await captureArchiveSnapshot(legacyRestoredDir, { auto: true, day: '2026-12-20', machineTag: 'win32-0ld123' });
      assert.equal(await hasOtherComputerMark(legacyRestoredDir), true, 'unknown legacy history tag stays careful when .alexandria/machine-id is absent');
    } finally {
      process.env.ALEXANDRIA_APP_DATA = savedAppData;
    }
  });

  await check('upgrading from a legacy known-folders marker without settings-state and moving immediately stays single-computer', async () => {
    const savedAppData = process.env.ALEXANDRIA_APP_DATA;
    const appDataKf = path.join(root, 'LegacyKfApp');
    const dirA = path.join(root, 'LegacyKfOrig');
    const dirB = path.join(root, 'LegacyKfMoved');
    try {
      await fs.mkdir(appDataKf, { recursive: true });
      process.env.ALEXANDRIA_APP_DATA = appDataKf;
      await ensureArchiveLayout(dirA);
      await atomicWriteFile(path.join(dirA, 'memory', 'notes', 'Open', 'One.md'), '# One\n\nOpen.\n', 'utf8');
      await atomicWriteFile(path.join(dirA, 'memory', 'notes', 'Shut', 'Secret.md'), '# Secret\n\nClosed.\n', 'utf8');
      await setFolderAgentAccess(dirA, 'Shut', false);
      const oldKey = legacyLocalMarkerKey(dirA);
      await atomicWriteJson(path.join(dirA, '.alexandria', `known-folders-${oldKey}.json`), {
        version: 1,
        sharedSeen: false,
        known: ['Open', 'Shut'],
        arrived: {},
        knownFiles: ['Open/One.md', 'Shut/Secret.md'],
        arrivedFiles: {},
      });

      const srv1 = await startServer({ archiveDir: dirA, port: 0 });
      try {
        await reconcileSyncArchive(dirA, { autoMerge: false, force: true });
        assert.equal(await hasOtherComputerMark(dirA), false);
      } finally {
        await srv1.close();
        closeNoteIndex(dirA);
      }

      await fs.rename(dirA, dirB);
      const srv2 = await startServer({ archiveDir: dirB, port: 0 });
      try {
        await reconcileSyncArchive(dirB, { autoMerge: false, force: true });
        assert.equal(await hasOtherComputerMark(dirB), false, 'moved archive remembers migrated legacy known-folders key');
        assert.equal(Boolean((await readPrivacyDoc(dirB)).sharedNotesClosedOnce), false);
      } finally {
        await srv2.close();
        closeNoteIndex(dirB);
      }
    } finally {
      process.env.ALEXANDRIA_APP_DATA = savedAppData;
    }
  });
} finally {
  if (prevAppData === undefined) delete process.env.ALEXANDRIA_APP_DATA;
  else process.env.ALEXANDRIA_APP_DATA = prevAppData;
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
