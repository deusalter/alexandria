#!/usr/bin/env node
// Two-computer folder rename synchronization test:
// Verifies that folder settings follow a rename on both computers, even when one computer
// renames a folder while the other edits a file inside it and files arrive out of order.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { atomicWriteFile, atomicWriteJson } from '../server/fs-atomic.mjs';
import { startServer } from '../server/index.mjs';
import { getNotesPrivacy, isNoteAllowedForAgents, setFolderAgentAccess } from '../server/notes/privacy.mjs';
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
const pcDir = path.join(root, 'pc');
const macDir = path.join(root, 'mac');
let pcSrv = null;
let macSrv = null;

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
    // Computer A renames ArchiveBox -> ArchiveBoxTwo
    const mv = await pcApi('POST', '/api/notes/move', { from: 'ArchiveBox', to: 'ArchiveBoxTwo' });
    assert.equal(mv.status, 200);

    // Settings summary lists only the new folder name, not a second entry for the old name
    const pcSummary = await getNotesPrivacy(pcDir);
    assert.deepEqual(
      pcSummary.folders.filter((f) => !f.allowAgents).map((f) => f.folder),
      ['ArchiveBoxTwo']
    );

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

    // Neither computer shows a second folder row in Settings
    const macSummary = await getNotesPrivacy(macDir);
    assert.deepEqual(
      macSummary.folders.filter((f) => !f.allowAgents).map((f) => f.folder),
      ['ArchiveBoxTwo']
    );
  });

  await check('joining two settings files keeps the stricter rule for every path and preserves rename marks', async () => {
    const fromA = {
      version: 1,
      updated: '2026-12-21T10:00:00.000Z',
      items: [
        { ref: 'note-folder:ArchiveBox', kind: 'note-folder', label: 'ArchiveBox', added: '2026-12-20', fromRename: true },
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
    const joined = joinRules(fromA, fromB);
    assert.deepEqual(
      joined.items.map((x) => [x.ref, Boolean(x.fromRename)]),
      [
        ['note-folder:ArchiveBox', true],
        ['note-folder:ArchiveBoxTwo', false],
        ['note-folder:Field', false],
      ]
    );
    assert.equal(joined.allow.some((x) => x.ref === 'note-folder:ArchiveBoxTwo'), false);
  });

  await check('explicitly clearing the old folder setting removes it on that computer', async () => {
    await setFolderAgentAccess(pcDir, 'ArchiveBox', true);
    assert.equal(await isNoteAllowedForAgents(pcDir, 'ArchiveBox/Log.md'), true);
    assert.equal(await isNoteAllowedForAgents(pcDir, 'ArchiveBoxTwo/Log.md'), false);
  });

  await check('renaming a folder back to its previous name restores its active entry', async () => {
    await fs.rm(path.join(pcDir, 'memory', 'notes', 'ArchiveBox'), { recursive: true, force: true });
    const back = await pcApi('POST', '/api/notes/move', { from: 'ArchiveBoxTwo', to: 'ArchiveBox' });
    assert.equal(back.status, 200);
    const summary = await getNotesPrivacy(pcDir);
    assert.deepEqual(
      summary.folders.filter((f) => !f.allowAgents).map((f) => f.folder),
      ['ArchiveBox']
    );
    assert.equal(await isNoteAllowedForAgents(pcDir, 'ArchiveBox/Log.md'), false);
    assert.equal(await isNoteAllowedForAgents(pcDir, 'ArchiveBoxTwo/Log.md'), false);
  });
} finally {
  if (pcSrv) await pcSrv.close();
  if (macSrv) await macSrv.close();
  await fs.rm(root, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
}

if (failed > 0) process.exit(1);
console.log('ALL PASSED');
