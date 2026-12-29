#!/usr/bin/env node
// Two-computer first-start synchronization test:
// Verifies that on a syncing archive whose settings file has not finished arriving yet,
// API queries hold back until settings land while regular file reading stays available,
// and that a wholly new local archive does not wait.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { atomicWriteFile, atomicWriteJson } from '../server/fs-atomic.mjs';
import { startServer } from '../server/index.mjs';
import { isExcluded } from '../server/memory/privacy.mjs';
import { isNoteAllowedForAgents, setFolderAgentAccess } from '../server/notes/privacy.mjs';
import { reconcileSyncArchive } from '../server/sync/engine.mjs';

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

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ax-settings-first-start-'));
const servers = [];

try {
  // 1. Computer A creates archive with folder settings -> writes archive.json mark
  const pcDir = path.join(root, 'pc');
  await ensureArchiveLayout(pcDir);
  await atomicWriteFile(path.join(pcDir, 'memory', 'notes', 'ArchiveBox', 'Log.md'), '# Log\n\nEntry one.\n', 'utf8');
  await atomicWriteFile(path.join(pcDir, 'memory', 'notes', 'Open', 'Index.md'), '# Index\n\nGeneral note.\n', 'utf8');
  await atomicWriteJson(path.join(pcDir, 'books', 'w-sample', 'meta.json'), { id: 'w-sample', title: 'Sample Book', author: 'Author', textIds: [] });
  await setFolderAgentAccess(pcDir, 'ArchiveBox', false);

  const pcMeta = JSON.parse(await fs.readFile(path.join(pcDir, 'archive.json'), 'utf8'));
  assert.equal(pcMeta.settings.count, 1, 'archive.json records settings count');

  await check('first start with archive.json holds back until settings file arrives while Notes stay readable', async () => {
    const macDir = path.join(root, 'mac-meta');
    await ensureArchiveLayout(macDir);
    // Sync delivers notes, book, and archive.json BEFORE privacy/exclusions.json
    await fs.mkdir(path.join(macDir, 'memory', 'notes', 'ArchiveBox'), { recursive: true });
    await fs.mkdir(path.join(macDir, 'memory', 'notes', 'Open'), { recursive: true });
    await fs.mkdir(path.join(macDir, 'books', 'w-sample'), { recursive: true });
    await fs.copyFile(path.join(pcDir, 'memory', 'notes', 'ArchiveBox', 'Log.md'), path.join(macDir, 'memory', 'notes', 'ArchiveBox', 'Log.md'));
    await fs.copyFile(path.join(pcDir, 'memory', 'notes', 'Open', 'Index.md'), path.join(macDir, 'memory', 'notes', 'Open', 'Index.md'));
    await fs.copyFile(path.join(pcDir, 'books', 'w-sample', 'meta.json'), path.join(macDir, 'books', 'w-sample', 'meta.json'));
    await fs.copyFile(path.join(pcDir, 'archive.json'), path.join(macDir, 'archive.json'));

    const srv = await startServer({ archiveDir: macDir, port: 0 });
    servers.push(srv);
    const api = makeClient(srv);

    // Notes remain readable in the app while waiting
    const noteRes = await api('GET', '/api/notes/file?path=' + encodeURIComponent('ArchiveBox/Log.md'));
    assert.equal(noteRes.status, 200);
    assert.match(noteRes.data.note.content, /Entry one\./);

    // Held back until settings file arrives
    assert.equal(await isNoteAllowedForAgents(macDir, 'ArchiveBox/Log.md'), false);
    assert.equal(await isNoteAllowedForAgents(macDir, 'Open/Index.md'), false);
    assert.equal(await isExcluded(macDir, 'w-sample'), true);

    // Now settings file arrives
    await fs.mkdir(path.join(macDir, 'privacy'), { recursive: true });
    await fs.copyFile(path.join(pcDir, 'privacy', 'exclusions.json'), path.join(macDir, 'privacy', 'exclusions.json'));

    assert.equal(await isNoteAllowedForAgents(macDir, 'ArchiveBox/Log.md'), false, 'ArchiveBox follows settings');
    assert.equal(await isNoteAllowedForAgents(macDir, 'Open/Index.md'), true, 'Open unlocks once settings arrive');
    assert.equal(await isExcluded(macDir, 'w-sample'), false, 'Book unlocks once settings arrive');
  });

  await check('first start with cloud placeholders holds back even before archive.json arrives', async () => {
    const macDir = path.join(root, 'mac-placeholders');
    await ensureArchiveLayout(macDir);
    await fs.mkdir(path.join(macDir, 'memory', 'notes', 'ArchiveBox'), { recursive: true });
    await fs.mkdir(path.join(macDir, 'memory', 'notes', 'Open'), { recursive: true });
    await fs.mkdir(path.join(macDir, 'manuscripts', 'ms-draft'), { recursive: true });
    await fs.copyFile(path.join(pcDir, 'memory', 'notes', 'ArchiveBox', 'Log.md'), path.join(macDir, 'memory', 'notes', 'ArchiveBox', 'Log.md'));
    await fs.copyFile(path.join(pcDir, 'memory', 'notes', 'Open', 'Index.md'), path.join(macDir, 'memory', 'notes', 'Open', 'Index.md'));
    // A cloud placeholder indicates the folder is still arriving
    await fs.writeFile(path.join(macDir, 'manuscripts', 'ms-draft', '01-one.md.onedrive'), Buffer.alloc(0));

    assert.equal(await isNoteAllowedForAgents(macDir, 'ArchiveBox/Log.md'), false);
    assert.equal(await isNoteAllowedForAgents(macDir, 'Open/Index.md'), false);

    // Once settings file arrives, rules take effect immediately
    await fs.mkdir(path.join(macDir, 'privacy'), { recursive: true });
    await fs.copyFile(path.join(pcDir, 'privacy', 'exclusions.json'), path.join(macDir, 'privacy', 'exclusions.json'));
    assert.equal(await isNoteAllowedForAgents(macDir, 'ArchiveBox/Log.md'), false);
    assert.equal(await isNoteAllowedForAgents(macDir, 'Open/Index.md'), true);
  });

  await check('settings file placeholder holds back until hydrated', async () => {
    const macDir = path.join(root, 'mac-rules-stub');
    await ensureArchiveLayout(macDir);
    await fs.mkdir(path.join(macDir, 'memory', 'notes', 'Open'), { recursive: true });
    await fs.mkdir(path.join(macDir, 'privacy'), { recursive: true });
    await fs.copyFile(path.join(pcDir, 'memory', 'notes', 'Open', 'Index.md'), path.join(macDir, 'memory', 'notes', 'Open', 'Index.md'));
    await fs.writeFile(path.join(macDir, 'privacy', 'exclusions.json.onedrive'), Buffer.alloc(0));

    assert.equal(await isNoteAllowedForAgents(macDir, 'Open/Index.md'), false);

    await fs.rm(path.join(macDir, 'privacy', 'exclusions.json.onedrive'), { force: true });
    await fs.copyFile(path.join(pcDir, 'privacy', 'exclusions.json'), path.join(macDir, 'privacy', 'exclusions.json'));
    assert.equal(await isNoteAllowedForAgents(macDir, 'Open/Index.md'), true);
  });

  await check('wholly new local archive does not wait', async () => {
    const freshDir = path.join(root, 'fresh');
    await ensureArchiveLayout(freshDir);
    await atomicWriteFile(path.join(freshDir, 'memory', 'notes', 'Open', 'Index.md'), '# Index\n\nFresh archive note.\n', 'utf8');
    await atomicWriteJson(path.join(freshDir, 'books', 'w-sample', 'meta.json'), { id: 'w-sample', title: 'Sample Book', author: 'Author', textIds: [] });

    const srv = await startServer({ archiveDir: freshDir, port: 0 });
    servers.push(srv);

    assert.equal(await isNoteAllowedForAgents(freshDir, 'Open/Index.md'), true);
    assert.equal(await isExcluded(freshDir, 'w-sample'), false);
  });

  await check('conflicting archive.json copy auto-settles cleanly keeping the larger count', async () => {
    const dir = path.join(root, 'merge-meta');
    await ensureArchiveLayout(dir);
    await atomicWriteJson(path.join(dir, 'archive.json'), { version: 1, settings: { count: 1, updated: '2026-12-20T10:00:00.000Z' } });
    await atomicWriteJson(path.join(dir, 'archive-MacBook-Pro.json'), { version: 1, settings: { count: 3, updated: '2026-12-20T11:00:00.000Z' } });

    const { conflicts } = await reconcileSyncArchive(dir, { autoMerge: true, cleanCache: false, force: true });
    assert.equal(conflicts.length, 0, 'no conflict surfaced for archive.json');
    const settled = JSON.parse(await fs.readFile(path.join(dir, 'archive.json'), 'utf8'));
    assert.equal(settled.settings.count, 3);
    const existsCopy = await fs.stat(path.join(dir, 'archive-MacBook-Pro.json')).then(() => true, () => false);
    assert.equal(existsCopy, false, 'copy moved to trash');
  });
} finally {
  for (const s of servers) await s.close();
  await fs.rm(root, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
}

if (failed > 0) process.exit(1);
console.log('ALL PASSED');
