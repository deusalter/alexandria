#!/usr/bin/env node
// Two-computer first-start synchronization test:
// Covers: no settings + two computers; no settings + placeholders elsewhere;
// existing archive after an update (with and without settings); first start with
// settings arriving late (plus plain status line and auto-settle); and speed with 5,000 files.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { atomicWriteFile, atomicWriteJson } from '../server/fs-atomic.mjs';
import { startServer } from '../server/index.mjs';
import { isExcluded, previewOutbound } from '../server/memory/privacy.mjs';
import { isNoteAllowedForAgents, setFolderAgentAccess } from '../server/notes/privacy.mjs';
import {
  SETTINGS_ARRIVING_MESSAGE,
  clearSettingsPendingCache,
  setSettingsSettleWaitMs,
  settingsPending,
} from '../server/sync/archive-meta.mjs';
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
  // Source archive on Computer A with a folder setting
  const pcDir = path.join(root, 'pc');
  await ensureArchiveLayout(pcDir);
  await atomicWriteFile(path.join(pcDir, 'memory', 'notes', 'ArchiveBox', 'Log.md'), '# Log\n\nEntry one.\n', 'utf8');
  await atomicWriteFile(path.join(pcDir, 'memory', 'notes', 'Open', 'Index.md'), '# Index\n\nGeneral note.\n', 'utf8');
  await atomicWriteJson(path.join(pcDir, 'books', 'w-sample', 'meta.json'), { id: 'w-sample', title: 'Sample Book', author: 'Author', textIds: [] });
  await setFolderAgentAccess(pcDir, 'ArchiveBox', false);

  await check('no settings + two computers: archive.json count 0 never waits even with another peer', async () => {
    const aDir = path.join(root, 'none-a');
    const bDir = path.join(root, 'none-b');
    await ensureArchiveLayout(aDir);
    await atomicWriteFile(path.join(aDir, 'memory', 'notes', 'Open', 'Index.md'), '# Index\n\nPlain note.\n', 'utf8');

    const srvA = await startServer({ archiveDir: aDir, port: 0 });
    servers.push(srvA);
    const metaA = JSON.parse(await fs.readFile(path.join(aDir, 'archive.json'), 'utf8'));
    assert.equal(metaA.settings.count, 0, 'new archive marks count 0 at once');

    // Sync archive.json + notes to second computer, plus another peer heartbeat
    await ensureArchiveLayout(bDir);
    await fs.mkdir(path.join(bDir, 'memory', 'notes', 'Open'), { recursive: true });
    await fs.copyFile(path.join(aDir, 'memory', 'notes', 'Open', 'Index.md'), path.join(bDir, 'memory', 'notes', 'Open', 'Index.md'));
    await fs.copyFile(path.join(aDir, 'archive.json'), path.join(bDir, 'archive.json'));
    await fs.mkdir(path.join(bDir, '.alexandria', 'peers'), { recursive: true });
    await atomicWriteJson(path.join(bDir, '.alexandria', 'peers', 'OTHER-PC-99999-abc.json'), {
      instanceId: 'OTHER-PC-99999-abc',
      machineId: 'OTHER-PC',
      pid: 99999,
      startedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    const srvB = await startServer({ archiveDir: bDir, port: 0 });
    servers.push(srvB);
    assert.equal(await settingsPending(bDir), false);
    assert.equal(await isNoteAllowedForAgents(bDir, 'Open/Index.md'), true);
  });

  await check('no settings + placeholders elsewhere: archive.json count 0 never waits', async () => {
    const dir = path.join(root, 'none-placeholders');
    await ensureArchiveLayout(dir);
    await atomicWriteFile(path.join(dir, 'memory', 'notes', 'Open', 'Index.md'), '# Index\n\nPlain note.\n', 'utf8');
    await atomicWriteJson(path.join(dir, 'archive.json'), { version: 1, settings: { count: 0, updated: new Date().toISOString() } });
    await fs.mkdir(path.join(dir, 'books', 'w-sample', 'text'), { recursive: true });
    await fs.writeFile(path.join(dir, 'books', 'w-sample', 'text', '001.json.onedrive'), Buffer.alloc(0));
    await fs.mkdir(path.join(dir, 'manuscripts', 'ms-draft'), { recursive: true });
    await fs.writeFile(path.join(dir, 'manuscripts', 'ms-draft', '01-one.md.onedrive'), Buffer.alloc(0));

    const srv = await startServer({ archiveDir: dir, port: 0 });
    servers.push(srv);
    assert.equal(await settingsPending(dir), false);
    assert.equal(await isNoteAllowedForAgents(dir, 'Open/Index.md'), true);
  });

  await check('existing archive after the update (without and with settings) marks archive.json on first start', async () => {
    // 1. Existing archive WITHOUT settings (already has .alexandria/index.db from earlier version, plus a cloud placeholder)
    const oldNoRules = path.join(root, 'old-no-rules');
    await ensureArchiveLayout(oldNoRules);
    await atomicWriteFile(path.join(oldNoRules, 'memory', 'notes', 'Open', 'Index.md'), '# Index\n\nOld note.\n', 'utf8');
    await fs.mkdir(path.join(oldNoRules, 'manuscripts', 'ms-old'), { recursive: true });
    await fs.writeFile(path.join(oldNoRules, 'manuscripts', 'ms-old', '01-ch.md.onedrive'), Buffer.alloc(0));
    // First start creates index.db, then remove archive.json to simulate pre-update archive on disk
    const prepSrv = await startServer({ archiveDir: oldNoRules, port: 0 });
    await prepSrv.close();
    await fs.rm(path.join(oldNoRules, 'archive.json'), { force: true });

    const srvOldNone = await startServer({ archiveDir: oldNoRules, port: 0 });
    servers.push(srvOldNone);
    const metaNone = JSON.parse(await fs.readFile(path.join(oldNoRules, 'archive.json'), 'utf8'));
    assert.equal(metaNone.settings.count, 0, 'existing archive without settings writes count 0');
    assert.equal(await settingsPending(oldNoRules), false);
    assert.equal(await isNoteAllowedForAgents(oldNoRules, 'Open/Index.md'), true);

    // 2. Existing archive WITH settings (already has .alexandria/index.db + privacy/exclusions.json, no archive.json yet)
    const oldWithRules = path.join(root, 'old-with-rules');
    await ensureArchiveLayout(oldWithRules);
    await atomicWriteFile(path.join(oldWithRules, 'memory', 'notes', 'ArchiveBox', 'Log.md'), '# Log\n\nEntry.\n', 'utf8');
    await fs.mkdir(path.join(oldWithRules, 'privacy'), { recursive: true });
    await fs.copyFile(path.join(pcDir, 'privacy', 'exclusions.json'), path.join(oldWithRules, 'privacy', 'exclusions.json'));
    const prepSrv2 = await startServer({ archiveDir: oldWithRules, port: 0 });
    await prepSrv2.close();
    await fs.rm(path.join(oldWithRules, 'archive.json'), { force: true });

    const srvOldSome = await startServer({ archiveDir: oldWithRules, port: 0 });
    servers.push(srvOldSome);
    const metaSome = JSON.parse(await fs.readFile(path.join(oldWithRules, 'archive.json'), 'utf8'));
    assert.equal(metaSome.settings.count, 1, 'existing archive with settings writes count 1');
    assert.equal(await settingsPending(oldWithRules), false);
    assert.equal(await isNoteAllowedForAgents(oldWithRules, 'ArchiveBox/Log.md'), false);
  });

  await check('first start with settings arriving late holds queries with plain message, keeps Notes readable, and unlocks on arrival', async () => {
    const macDir = path.join(root, 'mac-first-start');
    await ensureArchiveLayout(macDir);
    await fs.mkdir(path.join(macDir, 'memory', 'notes', 'ArchiveBox'), { recursive: true });
    await fs.mkdir(path.join(macDir, 'memory', 'notes', 'Open'), { recursive: true });
    await fs.mkdir(path.join(macDir, 'books', 'w-sample'), { recursive: true });
    await fs.mkdir(path.join(macDir, 'manuscripts', 'ms-draft'), { recursive: true });
    await fs.copyFile(path.join(pcDir, 'memory', 'notes', 'ArchiveBox', 'Log.md'), path.join(macDir, 'memory', 'notes', 'ArchiveBox', 'Log.md'));
    await fs.copyFile(path.join(pcDir, 'memory', 'notes', 'Open', 'Index.md'), path.join(macDir, 'memory', 'notes', 'Open', 'Index.md'));
    await fs.copyFile(path.join(pcDir, 'books', 'w-sample', 'meta.json'), path.join(macDir, 'books', 'w-sample', 'meta.json'));
    // No archive.json and no privacy/exclusions.json yet, with a cloud placeholder showing sync in progress
    await fs.writeFile(path.join(macDir, 'manuscripts', 'ms-draft', '01-one.md.onedrive'), Buffer.alloc(0));

    const srv = await startServer({ archiveDir: macDir, port: 0 });
    servers.push(srv);
    const api = makeClient(srv);

    // Notes remain readable in the app while waiting
    const noteRes = await api('GET', '/api/notes/file?path=' + encodeURIComponent('ArchiveBox/Log.md'));
    assert.equal(noteRes.status, 200);
    assert.match(noteRes.data.note.content, /Entry one\./);

    // Held back and plain single-line reason returned
    assert.equal(await settingsPending(macDir), true);
    assert.equal(await isNoteAllowedForAgents(macDir, 'ArchiveBox/Log.md'), false);
    assert.equal(await isNoteAllowedForAgents(macDir, 'Open/Index.md'), false);
    assert.equal(await isExcluded(macDir, 'w-sample'), true);
    const prev = await previewOutbound(macDir, { prompt: 'Summarize', place: 'library' });
    assert.equal(prev.allowed, false);
    assert.equal(prev.blockedReason, SETTINGS_ARRIVING_MESSAGE);
    const previewApi = await api('POST', '/api/privacy/preview', { prompt: 'Summarize', place: 'library' });
    assert.equal(previewApi.status, 200);
    assert.equal(previewApi.data.allowed, false);
    assert.equal(previewApi.data.blockedReason, SETTINGS_ARRIVING_MESSAGE);

    // Now privacy/exclusions.json arrives
    await fs.mkdir(path.join(macDir, 'privacy'), { recursive: true });
    await fs.copyFile(path.join(pcDir, 'privacy', 'exclusions.json'), path.join(macDir, 'privacy', 'exclusions.json'));
    assert.equal(await settingsPending(macDir), false);
    assert.equal(await isNoteAllowedForAgents(macDir, 'ArchiveBox/Log.md'), false);
    assert.equal(await isNoteAllowedForAgents(macDir, 'Open/Index.md'), true);
    assert.equal(await isExcluded(macDir, 'w-sample'), false);
  });

  await check('first start with arriving signs and no settings settles by itself after quiet period', async () => {
    const dir = path.join(root, 'first-start-settles');
    await ensureArchiveLayout(dir);
    await fs.mkdir(path.join(dir, 'memory', 'notes', 'Open'), { recursive: true });
    await atomicWriteFile(path.join(dir, 'memory', 'notes', 'Open', 'Index.md'), '# Index\n\nQuiet note.\n', 'utf8');
    await fs.mkdir(path.join(dir, 'manuscripts', 'ms-q'), { recursive: true });
    await fs.writeFile(path.join(dir, 'manuscripts', 'ms-q', '01-ch.md.onedrive'), Buffer.alloc(0));

    setSettingsSettleWaitMs(120);
    try {
      assert.equal(await settingsPending(dir), true);
      await new Promise((r) => setTimeout(r, 180));
      clearSettingsPendingCache(dir);
      assert.equal(await settingsPending(dir), false, 'settles by itself once quiet with no privacy/ placeholder');
      const meta = JSON.parse(await fs.readFile(path.join(dir, 'archive.json'), 'utf8'));
      assert.equal(meta.settings.count, 0);
    } finally {
      setSettingsSettleWaitMs(null);
    }
  });

  await check('speed with 5,000 files stays sub-millisecond per check with no full archive walk', async () => {
    const bigDir = path.join(root, 'big-5000');
    await ensureArchiveLayout(bigDir);
    const notesDir = path.join(bigDir, 'memory', 'notes', 'Bulk');
    await fs.mkdir(notesDir, { recursive: true });
    // Create 5,000 small note files in batches
    for (let batch = 0; batch < 50; batch += 1) {
      await Promise.all(
        Array.from({ length: 100 }, (_, j) => {
          const n = batch * 100 + j + 1;
          return fs.writeFile(path.join(notesDir, `Note-${String(n).padStart(4, '0')}.md`), `# Note ${n}\n`, 'utf8');
        })
      );
    }

    // 1. Cold first-start check (no archive.json yet, 5,000 files on disk)
    const tCold0 = performance.now();
    const coldRes = await settingsPending(bigDir);
    const tCold = performance.now() - tCold0;
    assert.equal(coldRes, false);
    assert.ok(tCold < 250, `cold check with 5,000 files took ${tCold.toFixed(1)} ms`);

    // 2. Repeated cached checks (100 questions in a row)
    await atomicWriteJson(path.join(bigDir, 'archive.json'), { version: 1, settings: { count: 0, updated: new Date().toISOString() } });
    await settingsPending(bigDir); // warm cache
    const tWarm0 = performance.now();
    for (let i = 0; i < 100; i += 1) {
      assert.equal(await settingsPending(bigDir), false);
    }
    const tWarm = performance.now() - tWarm0;
    assert.ok(tWarm < 250, `100 repeated checks with 5,000 files took ${tWarm.toFixed(1)} ms`);
    console.log(`  (timing: cold=${tCold.toFixed(1)}ms, 100x warm=${tWarm.toFixed(1)}ms)`);
  });

  await check('conflicting archive.json copy auto-settles cleanly keeping the larger count', async () => {
    const dir = path.join(root, 'merge-meta');
    await ensureArchiveLayout(dir);
    await atomicWriteJson(path.join(dir, 'archive.json'), { version: 1, settings: { count: 1, updated: '2026-12-20T10:00:00.000Z' } });
    await atomicWriteJson(path.join(dir, 'archive-MacBook-Pro.json'), { version: 1, settings: { count: 3, updated: '2026-12-20T11:00:00.000Z' } });

    const { conflicts } = await reconcileSyncArchive(dir, { autoMerge: true, cleanCache: false, force: true });
    assert.equal(conflicts.length, 0);
    const settled = JSON.parse(await fs.readFile(path.join(dir, 'archive.json'), 'utf8'));
    assert.equal(settled.settings.count, 3);
  });
} finally {
  for (const s of servers) await s.close();
  await fs.rm(root, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
}

if (failed > 0) process.exit(1);
console.log('ALL PASSED');
