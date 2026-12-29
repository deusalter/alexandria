#!/usr/bin/env node
// Two-computer folder rename synchronization test:
// Verifies that folder settings follow a rename on both computers, stay visible whenever a folder
// with the previous name exists again, do not pile up across repeated renames, and remain accurate
// when two folders swap names.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { atomicWriteFile, atomicWriteJson } from '../server/fs-atomic.mjs';
import { startServer } from '../server/index.mjs';
import { getNotesPrivacy, isFolderAllowedForAgents, isNoteAllowedForAgents, readPrivacyDoc, setFolderAgentAccess } from '../server/notes/privacy.mjs';
import { joinRules } from '../server/sync/rules.mjs';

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

async function copyTree(src, dst) {
  await fs.mkdir(dst, { recursive: true });
  for (const e of await fs.readdir(src, { withFileTypes: true })) {
    if (e.name === '.alexandria') continue;
    const s = path.join(src, e.name);
    const d = path.join(dst, e.name);
    if (e.isDirectory()) await copyTree(s, d);
    else if (e.isFile()) await fs.copyFile(s, d);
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

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ax-folder-rename-sync-'));
const pcDir = path.join(root, 'OneDrive', 'pc');
const macDir = path.join(root, 'OneDrive', 'mac');
const soloDir = path.join(root, 'local-only');
const peerDir = path.join(root, 'shared-peer');
let pcSrv = null;
let macSrv = null;
let soloSrv = null;
let peerSrv = null;

try {
  await ensureArchiveLayout(pcDir);
  await atomicWriteFile(path.join(pcDir, 'memory', 'notes', 'ArchiveBox', 'Log.md'), '# Log\n\nInitial line on both computers.\n', 'utf8');
  await atomicWriteFile(path.join(pcDir, 'memory', 'notes', 'ArchiveBox', 'Notes.md'), '# Notes\n\nSecond file in folder.\n', 'utf8');
  await atomicWriteFile(path.join(pcDir, 'memory', 'notes', 'Open', 'Index.md'), '# Index\n\nRegular folder note.\n', 'utf8');
  await atomicWriteJson(path.join(pcDir, 'privacy', 'exclusions.json'), {
    version: 1,
    updated: '2026-12-20T18:00:00.000Z',
    items: [{ ref: 'note-folder:ArchiveBox', kind: 'note-folder', label: 'ArchiveBox', added: '2026-12-20' }],
  });
  await copyTree(pcDir, macDir);

  pcSrv = await startServer({ archiveDir: pcDir, port: 0 });
  macSrv = await startServer({ archiveDir: macDir, port: 0 });
  const pcApi = makeClient(pcSrv);
  const macApi = makeClient(macSrv);

  await check('renaming a folder on one computer keeps its setting for files returning from the other', async () => {
    const mv = await pcApi('POST', '/api/notes/move', { from: 'ArchiveBox', to: 'ArchiveBoxTwo' });
    assert.equal(mv.status, 200);

    // While the old folder does not exist on disk, neither summary nor Settings shows a second folder
    const pcSummary = await getNotesPrivacy(pcDir);
    assert.deepEqual(pcSummary.folders.filter((f) => !f.allowAgents).map((f) => f.folder), ['ArchiveBoxTwo']);
    const pcExclAbsent = await pcApi('GET', '/api/privacy/exclusions');
    assert.equal(pcExclAbsent.data.items.find((x) => x.ref === 'note-folder:ArchiveBox')?.fromRename, 'note-folder:ArchiveBoxTwo');

    // Computer B edits ArchiveBox/Log.md before hearing about the rename
    const got = await macApi('GET', '/api/notes/file?path=' + encodeURIComponent('ArchiveBox/Log.md'));
    assert.equal(got.status, 200);
    const put = await macApi('PUT', '/api/notes/file', {
      path: 'ArchiveBox/Log.md',
      content: `${got.data.note.content}\nLine written on the second computer.\n`,
      expectedRev: got.data.note.rev,
    });
    assert.equal(put.status, 200);

    // Sync copies the edited file from B back to A under the old folder name
    await fs.mkdir(path.join(pcDir, 'memory', 'notes', 'ArchiveBox'), { recursive: true });
    await fs.copyFile(
      path.join(macDir, 'memory', 'notes', 'ArchiveBox', 'Log.md'),
      path.join(pcDir, 'memory', 'notes', 'ArchiveBox', 'Log.md')
    );

    // Sync copies A's settings file to B while B still holds the edited file under the old folder name
    await fs.copyFile(
      path.join(pcDir, 'privacy', 'exclusions.json'),
      path.join(macDir, 'privacy', 'exclusions.json')
    );

    assert.equal(await isNoteAllowedForAgents(pcDir, 'ArchiveBoxTwo/Log.md'), false, 'new folder on A');
    assert.equal(await isNoteAllowedForAgents(pcDir, 'ArchiveBox/Log.md'), false, 'returned old folder on A');
    assert.equal(await isNoteAllowedForAgents(macDir, 'ArchiveBox/Log.md'), false, 'old folder on B after settings sync');
    assert.equal(await isNoteAllowedForAgents(pcDir, 'Open/Index.md'), true, 'unrelated folder unaffected');

    // Because ArchiveBox now exists again on disk, it IS shown in Settings and the folder menu
    const pcSummaryPresent = await getNotesPrivacy(pcDir);
    assert.deepEqual(
      pcSummaryPresent.folders.filter((f) => !f.allowAgents).map((f) => f.folder),
      ['ArchiveBox', 'ArchiveBoxTwo']
    );
    const pcExclPresent = await pcApi('GET', '/api/privacy/exclusions');
    const oldItem = pcExclPresent.data.items.find((x) => x.ref === 'note-folder:ArchiveBox');
    assert.ok(oldItem && !oldItem.fromRename, 'shown in Settings when the old folder exists again');
  });

  await check('recreating a renamed folder shows it as closed, and one press opens it and drops the marker', async () => {
    await fs.rm(path.join(pcDir, 'memory', 'notes', 'ArchiveBox'), { recursive: true, force: true });
    // Create a brand-new folder with the former name via the API
    const mk = await pcApi('POST', '/api/notes/folder', { path: 'ArchiveBox' });
    assert.equal(mk.status, 201);
    assert.equal(await isFolderAllowedForAgents(pcDir, 'ArchiveBox'), false, 'recreated folder is closed');

    // Folder tree and Settings both show it as closed
    const tree = await pcApi('GET', '/api/notes/tree?sync=1');
    const folderEntry = (tree.data.folders || []).find((f) => f.path === 'ArchiveBox');
    assert.ok(folderEntry && folderEntry.allowAgents === false, 'folder menu shows it as closed');
    const settingsRes = await pcApi('GET', '/api/privacy/exclusions');
    const row = settingsRes.data.items.find((x) => x.ref === 'note-folder:ArchiveBox');
    assert.ok(row && !row.fromRename, 'Settings shows recreated folder as closed');

    // One press opens it and removes the marker completely
    const openRes = await pcApi('PUT', '/api/notes/privacy', { folders: [{ folder: 'ArchiveBox', allowAgents: true }] });
    assert.equal(openRes.status, 200);
    assert.equal(await isFolderAllowedForAgents(pcDir, 'ArchiveBox'), true, 'opened in one press');
    assert.equal(await isFolderAllowedForAgents(pcDir, 'ArchiveBoxTwo'), false, 'renamed folder stays closed');
    const doc = await readPrivacyDoc(pcDir);
    assert.equal(doc.items.some((x) => x.ref === 'note-folder:ArchiveBox'), false, 'marker is gone from disk');
  });

  await check('renaming A -> B -> C -> A does not pile up markers and drops a marker when given a rule of its own', async () => {
    await fs.rm(path.join(pcDir, 'memory', 'notes', 'ArchiveBox'), { recursive: true, force: true });
    await atomicWriteFile(path.join(pcDir, 'memory', 'notes', 'ChainA', 'One.md'), '# One\n\nChain note.\n', 'utf8');
    await setFolderAgentAccess(pcDir, 'ChainA', false);

    // Cycle A -> B -> C -> A three times
    for (let i = 0; i < 3; i += 1) {
      assert.equal((await pcApi('POST', '/api/notes/move', { from: 'ChainA', to: 'ChainB' })).status, 200);
      assert.equal((await pcApi('POST', '/api/notes/move', { from: 'ChainB', to: 'ChainC' })).status, 200);
      assert.equal((await pcApi('POST', '/api/notes/move', { from: 'ChainC', to: 'ChainA' })).status, 200);
    }

    const doc = await readPrivacyDoc(pcDir);
    const chainItems = doc.items.filter((x) => x.ref.startsWith('note-folder:Chain'));
    assert.deepEqual(
      chainItems.map((x) => [x.ref, x.fromRename || null]),
      [
        ['note-folder:ChainA', null],
        ['note-folder:ChainB', 'note-folder:ChainA'],
        ['note-folder:ChainC', 'note-folder:ChainA'],
      ]
    );
    assert.equal(await isNoteAllowedForAgents(pcDir, 'ChainA/One.md'), false);
    // Settings hides non-existent ChainB and ChainC
    const summary = await getNotesPrivacy(pcDir);
    assert.deepEqual(
      summary.folders.filter((f) => f.folder.startsWith('Chain') && !f.allowAgents).map((f) => f.folder),
      ['ChainA']
    );

    // Giving ChainB its own rule drops its rename marker
    await setFolderAgentAccess(pcDir, 'ChainB', false);
    const docAfterOwn = await readPrivacyDoc(pcDir);
    assert.equal(docAfterOwn.items.find((x) => x.ref === 'note-folder:ChainB')?.fromRename, undefined);
    // Clearing ChainA also clears ChainC (which had no folder on disk), leaving ChainB untouched
    await setFolderAgentAccess(pcDir, 'ChainA', true);
    const docAfterClear = await readPrivacyDoc(pcDir);
    assert.deepEqual(
      docAfterClear.items.filter((x) => x.ref.startsWith('note-folder:Chain')).map((x) => [x.ref, x.fromRename || null]),
      [['note-folder:ChainB', null]]
    );
  });

  await check('swapping two folder names leaves no leftover closing or opening the wrong folder', async () => {
    // Swap 1: SwapClosed (closed) <-> SwapOpen (open)
    await atomicWriteFile(path.join(pcDir, 'memory', 'notes', 'SwapClosed', 'Secret.md'), '# Secret\n\nClosed file.\n', 'utf8');
    await atomicWriteFile(path.join(pcDir, 'memory', 'notes', 'SwapOpen', 'Public.md'), '# Public\n\nOpen file.\n', 'utf8');
    await setFolderAgentAccess(pcDir, 'SwapClosed', false);

    assert.equal((await pcApi('POST', '/api/notes/move', { from: 'SwapClosed', to: 'SwapTmp' })).status, 200);
    assert.equal((await pcApi('POST', '/api/notes/move', { from: 'SwapOpen', to: 'SwapClosed' })).status, 200);
    assert.equal((await pcApi('POST', '/api/notes/move', { from: 'SwapTmp', to: 'SwapOpen' })).status, 200);

    // SwapClosed now holds the open folder -> must be open; SwapOpen now holds the closed folder -> must be closed
    assert.equal(await isFolderAllowedForAgents(pcDir, 'SwapClosed'), true, 'open folder moved to SwapClosed stays open');
    assert.equal(await isNoteAllowedForAgents(pcDir, 'SwapClosed/Public.md'), true);
    assert.equal(await isFolderAllowedForAgents(pcDir, 'SwapOpen'), false, 'closed folder moved to SwapOpen stays closed');
    assert.equal(await isNoteAllowedForAgents(pcDir, 'SwapOpen/Secret.md'), false);

    // Swap 2: Two closed folders where only one has an allowed subfolder (PairA closed, PairB closed + PairB/Sub open)
    await atomicWriteFile(path.join(pcDir, 'memory', 'notes', 'PairA', 'Sub', 'Item.md'), '# A\n\nClosed sub.\n', 'utf8');
    await atomicWriteFile(path.join(pcDir, 'memory', 'notes', 'PairB', 'Sub', 'Item.md'), '# B\n\nOpen sub.\n', 'utf8');
    await setFolderAgentAccess(pcDir, 'PairA', false);
    await setFolderAgentAccess(pcDir, 'PairB', false);
    await setFolderAgentAccess(pcDir, 'PairB/Sub', true);

    assert.equal((await pcApi('POST', '/api/notes/move', { from: 'PairA', to: 'PairTmp' })).status, 200);
    assert.equal((await pcApi('POST', '/api/notes/move', { from: 'PairB', to: 'PairA' })).status, 200);
    assert.equal((await pcApi('POST', '/api/notes/move', { from: 'PairTmp', to: 'PairB' })).status, 200);

    assert.equal(await isFolderAllowedForAgents(pcDir, 'PairA'), false);
    assert.equal(await isNoteAllowedForAgents(pcDir, 'PairA/Sub/Item.md'), true, 'PairB/Sub allow followed PairB to PairA');
    assert.equal(await isFolderAllowedForAgents(pcDir, 'PairB'), false);
    assert.equal(await isNoteAllowedForAgents(pcDir, 'PairB/Sub/Item.md'), false, 'PairA/Sub stayed closed after moving to PairB');
  });

  await check('renaming only case or Unicode accent spelling keeps one rule with no rename marker', async () => {
    const { movedRules } = await import('../server/notes/privacy.mjs');
    const nfc = 'Été'.normalize('NFC');
    const nfd = 'Été'.normalize('NFD');
    const rule = (ref) => ({ ref, kind: 'note-folder', label: ref.slice('note-folder:'.length), added: '2026-12-20' });
    const byCase = movedRules({ items: [rule(`note-folder:${nfc}`)], allow: [] }, nfc, 'ÉTÉ', true, false, { keepOld: true });
    assert.deepEqual(byCase.items.map((x) => [x.ref, x.fromRename || null]), [['note-folder:ÉTÉ', null]]);
    const byForm = movedRules({ items: [rule(`note-folder:${nfc}`)], allow: [] }, nfc, nfd, true, false, { keepOld: true });
    assert.deepEqual(byForm.items.map((x) => [x.ref, x.fromRename || null]), [[`note-folder:${nfd}`, null]]);
  });

  await check('on one computer without sync, renaming a folder moves its rule without leaving a rename marker', async () => {
    await ensureArchiveLayout(soloDir);
    await atomicWriteFile(path.join(soloDir, 'memory', 'notes', 'Solo', 'Note.md'), '# Note\n\nLocal only.\n', 'utf8');
    await setFolderAgentAccess(soloDir, 'Solo', false);
    soloSrv = await startServer({ archiveDir: soloDir, port: 0 });
    const soloApi = makeClient(soloSrv);
    const mv = await soloApi('POST', '/api/notes/move', { from: 'Solo', to: 'SoloTwo' });
    assert.equal(mv.status, 200);
    const doc = await readPrivacyDoc(soloDir);
    assert.deepEqual(doc.items.map((x) => [x.ref, x.fromRename || null]), [['note-folder:SoloTwo', null]]);
    assert.equal(await isFolderAllowedForAgents(soloDir, 'Solo'), true);
    assert.equal(await isFolderAllowedForAgents(soloDir, 'SoloTwo'), false);
  });

  await check('an archive outside a cloud folder with another peer still keeps the former folder rule on rename', async () => {
    await ensureArchiveLayout(peerDir);
    await atomicWriteFile(path.join(peerDir, 'memory', 'notes', 'Shared', 'Note.md'), '# Note\n\nTwo peers.\n', 'utf8');
    await setFolderAgentAccess(peerDir, 'Shared', false);
    await atomicWriteJson(path.join(peerDir, '.alexandria', 'peers', 'other-peer.json'), {
      instanceId: 'darwin-other-9999-abc',
      machineId: 'darwin-other',
      platform: 'darwin',
      pid: 9999,
      startedAt: new Date().toISOString(),
      heartbeatAt: new Date().toISOString(),
    });
    peerSrv = await startServer({ archiveDir: peerDir, port: 0 });
    const peerApi = makeClient(peerSrv);
    const mv = await peerApi('POST', '/api/notes/move', { from: 'Shared', to: 'SharedTwo' });
    assert.equal(mv.status, 200);
    const doc = await readPrivacyDoc(peerDir);
    assert.deepEqual(
      doc.items.filter((x) => x.ref.startsWith('note-folder:')).map((x) => [x.ref, x.fromRename || null]),
      [
        ['note-folder:Shared', 'note-folder:SharedTwo'],
        ['note-folder:SharedTwo', null],
      ]
    );
  });

  await check('joining two settings files keeps the stricter rule for every path and preserves rename marks', async () => {
    const fromA = {
      version: 1,
      updated: '2026-12-21T10:00:00.000Z',
      items: [
        { ref: 'note-folder:ArchiveBox', kind: 'note-folder', label: 'ArchiveBox', added: '2026-12-20', fromRename: 'note-folder:ArchiveBoxTwo' },
        { ref: 'note-folder:ArchiveBoxTwo', kind: 'note-folder', label: 'ArchiveBoxTwo', added: '2026-12-20' },
      ],
    };
    const fromB = {
      version: 1,
      updated: '2026-12-21T10:05:00.000Z',
      items: [
        { ref: 'note-folder:ArchiveBox', kind: 'note-folder', label: 'ArchiveBox', added: '2026-12-20' },
        { ref: 'note-folder:Field', kind: 'note-folder', label: 'Field', added: '2026-12-21' },
      ],
      allow: [{ ref: 'note-folder:ArchiveBoxTwo', kind: 'note-folder', label: 'ArchiveBoxTwo', added: '2026-12-21' }],
    };
    const joinedAB = joinRules(fromA, fromB);
    const joinedBA = joinRules(fromB, fromA);
    assert.deepEqual(joinedAB, joinedBA, 'joinRules is commutative');
    assert.deepEqual(
      joinedAB.items.map((x) => [x.ref, x.fromRename || null]),
      [
        ['note-folder:ArchiveBox', 'note-folder:ArchiveBoxTwo'],
        ['note-folder:ArchiveBoxTwo', null],
        ['note-folder:Field', null],
      ]
    );
    assert.equal(joinedAB.allow.some((x) => x.ref === 'note-folder:ArchiveBoxTwo'), false);
  });
} finally {
  if (pcSrv) await pcSrv.close();
  if (macSrv) await macSrv.close();
  if (soloSrv) await soloSrv.close();
  if (peerSrv) await peerSrv.close();
  await fs.rm(root, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
}

if (failed > 0) process.exit(1);
console.log('ALL PASSED');
