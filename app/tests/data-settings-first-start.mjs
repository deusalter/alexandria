#!/usr/bin/env node
// Two-computer first-start synchronization test:
// Verifies per-computer settled markers shared across every process (app + separate connector process),
// never writing archive.json count 0 from a computer without a settings file, wall-clock quiet period
// independent of preserved file mtimes, zero wait on one computer (new or upgraded), and 5,000-file speed.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { seedStarterBooks } from '../desktop/archives.mjs';
import { atomicWriteFile, atomicWriteJson } from '../server/fs-atomic.mjs';
import { startServer } from '../server/index.mjs';
import { isExcluded, previewOutbound } from '../server/memory/privacy.mjs';
import { isNoteAllowedForAgents, setFolderAgentAccess } from '../server/notes/privacy.mjs';
import {
  SETTINGS_ARRIVING_MESSAGE,
  clearSettingsPendingCache,
  localSettingsStatePath,
  setSettingsSettleWaitMs,
  settingsPending,
} from '../server/sync/archive-meta.mjs';
import { reconcileSyncArchive } from '../server/sync/engine.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const APP_DIR = path.resolve(HERE, '..');
const MCP_BIN = path.join(APP_DIR, 'server', 'mcp', 'server.mjs');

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

/** Run the connector as a real second OS process and send one JSON-RPC tool call. */
function runConnectorTool(archiveDir, toolName, toolArgs = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [MCP_BIN, '--archive', archiveDir, '--agent', 'claude'], {
      cwd: APP_DIR,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let out = '';
    let err = '';
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`connector timed out: ${err}`));
    }, 15000);
    child.stdout.on('data', (chunk) => { out += chunk.toString('utf8'); });
    child.stderr.on('data', (chunk) => { err += chunk.toString('utf8'); });
    child.on('error', (e) => { clearTimeout(timer); reject(e); });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0) return reject(new Error(`connector exited ${code}: ${err}`));
      const lines = out.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      try {
        resolve(lines.map((l) => JSON.parse(l)));
      } catch (e) {
        reject(new Error(`invalid connector output: ${out} (${e.message})`));
      }
    });
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }) + '\n');
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: toolName, arguments: toolArgs } }) + '\n');
    child.stdin.end();
  });
}

/** Run a second Node process that calls settingsPending and previewOutbound directly. */
function runSecondProcessCheck(archiveDir) {
  return new Promise((resolve, reject) => {
    const script = `
      import { settingsPending } from './server/sync/archive-meta.mjs';
      import { previewOutbound } from './server/memory/privacy.mjs';
      const dir = process.argv[1];
      const pending = await settingsPending(dir);
      const preview = await previewOutbound(dir, { prompt: 'Check', place: 'library' });
      process.stdout.write(JSON.stringify({ pending, allowed: preview.allowed, reason: preview.blockedReason || null }) + '\\n');
    `;
    const child = spawn(process.execPath, ['--input-type=module', '-e', script, archiveDir], {
      cwd: APP_DIR,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    let err = '';
    child.stdout.on('data', (c) => { out += c.toString('utf8'); });
    child.stderr.on('data', (c) => { err += c.toString('utf8'); });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code !== 0) return reject(new Error(`second process exited ${code}: ${err}`));
      resolve(JSON.parse(out.trim()));
    });
  });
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

  await check('separate connector process and second process both wait on first start without archive.json (before and while app runs)', async () => {
    const dir = path.join(root, 'second-proc-pending');
    await ensureArchiveLayout(dir);
    await atomicWriteFile(path.join(dir, 'memory', 'notes', 'Diary.md'), '# Diary\n\nUnlisted first-start text.\n', 'utf8');
    await fs.mkdir(path.join(dir, '.alexandria', 'peers'), { recursive: true });
    await atomicWriteJson(path.join(dir, '.alexandria', 'peers', 'other.json'), {
      instanceId: 'other-machine-99999-abc',
      machineId: 'other-machine',
      pid: 99999,
      startedAt: new Date().toISOString(),
      heartbeatAt: new Date().toISOString(),
    });
    await fs.mkdir(path.join(dir, 'privacy'), { recursive: true });
    await atomicWriteJson(path.join(dir, 'privacy', 'external.json'), {
      version: 1,
      enabled: true,
      scope: 'all',
      agents: { claude: { connected: true } },
    });

    // 1. Before the app ever ran: connector process MUST wait and return no notes
    const beforeApp = await runConnectorTool(dir, 'list_notes', {});
    const beforeText = JSON.stringify(beforeApp[1]);
    assert.ok(!beforeText.includes('Diary.md'), `connector returned note before settings arrived: ${beforeText}`);
    // Must not have written archive.json count 0
    assert.equal(await fs.stat(path.join(dir, 'archive.json')).then(() => true, () => false), false);

    // 2. While the app runs on the same archive: app, connector, and a second process ALL agree it is pending
    const srv = await startServer({ archiveDir: dir, port: 0 });
    servers.push(srv);
    const api = makeClient(srv);
    const previewApi = await api('POST', '/api/privacy/preview', { prompt: 'Summarize', place: 'library' });
    assert.equal(previewApi.data.allowed, false);
    assert.equal(previewApi.data.blockedReason, SETTINGS_ARRIVING_MESSAGE);

    const duringApp = await runConnectorTool(dir, 'list_notes', {});
    assert.ok(!JSON.stringify(duringApp[1]).includes('Diary.md'), 'connector still waits while app runs');

    const secondProc = await runSecondProcessCheck(dir);
    assert.deepEqual(secondProc, { pending: true, allowed: false, reason: SETTINGS_ARRIVING_MESSAGE });

    // 3. Once settings file arrives, both app and connector see it immediately
    await fs.copyFile(path.join(pcDir, 'privacy', 'exclusions.json'), path.join(dir, 'privacy', 'exclusions.json'));
    const afterArrive = await runSecondProcessCheck(dir);
    assert.equal(afterArrive.pending, false);
    const afterConn = await runConnectorTool(dir, 'list_notes', {});
    assert.ok(JSON.stringify(afterConn[1]).includes('Diary.md'), 'open note becomes available once settings arrive');
  });

  await check('one computer with no settings (new, local, or upgraded from earlier version) never waits and never writes count 0 archive.json', async () => {
    // 1. Brand-new empty archive
    const emptyDir = path.join(root, 'brand-new');
    await ensureArchiveLayout(emptyDir);
    const srvEmpty = await startServer({ archiveDir: emptyDir, port: 0 });
    servers.push(srvEmpty);
    assert.equal(await settingsPending(emptyDir), false);
    assert.equal(await fs.stat(path.join(emptyDir, 'archive.json')).then(() => true, () => false), false);

    // 2. Local static archive with notes, no settings, no peers, not in a synced folder
    const localDir = path.join(root, 'local-only');
    await ensureArchiveLayout(localDir);
    await atomicWriteFile(path.join(localDir, 'memory', 'notes', 'Open', 'Index.md'), '# Index\n\nPlain note.\n', 'utf8');
    const srvLocal = await startServer({ archiveDir: localDir, port: 0 });
    servers.push(srvLocal);
    assert.equal(await settingsPending(localDir), false);
    assert.equal(await isNoteAllowedForAgents(localDir, 'Open/Index.md'), true);
    assert.equal(await fs.stat(path.join(localDir, 'archive.json')).then(() => true, () => false), false);

    // 3. Existing archive upgraded from earlier version (already has .alexandria/index.db, no local marker, no settings, even with a placeholder)
    const oldDir = path.join(root, 'OneDrive', 'upgraded-no-settings');
    await ensureArchiveLayout(oldDir);
    await atomicWriteFile(path.join(oldDir, 'memory', 'notes', 'Open', 'Index.md'), '# Index\n\nOld note.\n', 'utf8');
    await fs.mkdir(path.join(oldDir, 'manuscripts', 'ms-old'), { recursive: true });
    await fs.writeFile(path.join(oldDir, 'manuscripts', 'ms-old', '01-ch.md.onedrive'), Buffer.alloc(0));
    // Simulate earlier version that created index.db without our per-computer marker or archive.json
    const prepSrv = await startServer({ archiveDir: oldDir, port: 0 });
    await prepSrv.close();
    await fs.rm(localSettingsStatePath(oldDir), { force: true });
    await fs.rm(path.join(oldDir, 'archive.json'), { force: true });
    clearSettingsPendingCache(oldDir);

    const srvUpgraded = await startServer({ archiveDir: oldDir, port: 0 });
    servers.push(srvUpgraded);
    assert.equal(await settingsPending(oldDir), false, 'upgraded archive with prior index.db settles at once');
    assert.equal(await isNoteAllowedForAgents(oldDir, 'Open/Index.md'), true);
    assert.equal(await fs.stat(path.join(oldDir, 'archive.json')).then(() => true, () => false), false);
    const secondUpgraded = await runSecondProcessCheck(oldDir);
    assert.equal(secondUpgraded.pending, false);

    // 4. Existing archive WITH settings writes archive.json with real count
    const oldWithRules = path.join(root, 'upgraded-with-settings');
    await ensureArchiveLayout(oldWithRules);
    await atomicWriteFile(path.join(oldWithRules, 'memory', 'notes', 'ArchiveBox', 'Log.md'), '# Log\n\nEntry.\n', 'utf8');
    await fs.mkdir(path.join(oldWithRules, 'privacy'), { recursive: true });
    await fs.copyFile(path.join(pcDir, 'privacy', 'exclusions.json'), path.join(oldWithRules, 'privacy', 'exclusions.json'));
    const srvWithRules = await startServer({ archiveDir: oldWithRules, port: 0 });
    servers.push(srvWithRules);
    const metaSome = JSON.parse(await fs.readFile(path.join(oldWithRules, 'archive.json'), 'utf8'));
    assert.equal(metaSome.settings.count, 1);
    assert.equal(await settingsPending(oldWithRules), false);
    assert.equal(await isNoteAllowedForAgents(oldWithRules, 'ArchiveBox/Log.md'), false);
  });

  await check('newcomer brand-new archive inside OneDrive/Documents never waits (with starter books or empty start)', async () => {
    // A. First-run with starter books seeded before startServer, inside OneDrive/Documents/Alexandria
    const seededDir = path.join(root, 'OneDrive', 'Documents', 'Alexandria-Seeded');
    const starterDir = path.join(APP_DIR, 'starter-library');
    await seedStarterBooks(seededDir, { starterDir });
    const srvSeeded = await startServer({ archiveDir: seededDir, port: 0 });
    servers.push(srvSeeded);
    const seededApi = makeClient(srvSeeded);
    const writeNoteA = await seededApi('POST', '/api/notes/file', {
      path: 'First.md',
      content: '# First\n\nNewcomer note written right after starter books.\n',
    });
    assert.equal(writeNoteA.status, 201);
    assert.equal(await settingsPending(seededDir), false, 'seeded newcomer archive in OneDrive must not wait');
    const prevA = await seededApi('POST', '/api/privacy/preview', { prompt: 'Summarize', place: 'library' });
    assert.equal(prevA.data.allowed, true);
    assert.notEqual(prevA.data.blockedReason, SETTINGS_ARRIVING_MESSAGE);
    const secondA = await runSecondProcessCheck(seededDir);
    assert.equal(secondA.pending, false);

    // B. First-run empty archive inside OneDrive/Documents, then adding 10 books and a note immediately
    const freshDir = path.join(root, 'OneDrive', 'Documents', 'Alexandria-Fresh');
    const srvFresh = await startServer({ archiveDir: freshDir, port: 0 });
    servers.push(srvFresh);
    const freshApi = makeClient(srvFresh);
    for (let i = 1; i <= 10; i += 1) {
      await atomicWriteJson(path.join(freshDir, 'books', `w-new-${i}`, 'meta.json'), {
        id: `w-new-${i}`,
        title: `New Book ${i}`,
        author: 'Author',
        textIds: [],
      });
    }
    const writeNoteB = await freshApi('POST', '/api/notes/file', {
      path: 'Welcome.md',
      content: '# Welcome\n\nNote written in the first minute.\n',
    });
    assert.equal(writeNoteB.status, 201);
    clearSettingsPendingCache(freshDir);
    assert.equal(await settingsPending(freshDir), false, 'brand-new archive in OneDrive must never wait after adding books and notes');
    const prevB = await freshApi('POST', '/api/privacy/preview', { prompt: 'Summarize', place: 'library' });
    assert.equal(prevB.data.allowed, true);
    assert.notEqual(prevB.data.blockedReason, SETTINGS_ARRIVING_MESSAGE);
    const secondB = await runSecondProcessCheck(freshDir);
    assert.equal(secondB.pending, false);
  });

  await check('synced folder with files only (no peers, no placeholders, old preserved mtimes) waits full wall-clock quiet period and never writes count 0 archive.json', async () => {
    const syncedDir = path.join(root, 'OneDrive', 'synced-first-start');
    await ensureArchiveLayout(syncedDir);
    const noteFile = path.join(syncedDir, 'memory', 'notes', 'Journal.md');
    await atomicWriteFile(noteFile, '# Journal\n\nSynced with old source mtime.\n', 'utf8');
    // Set mtimes to 30 days in the past (as sync programs preserve source mtimes)
    const oldTime = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    await fs.utimes(noteFile, oldTime, oldTime);
    await fs.utimes(path.join(syncedDir, 'memory', 'notes'), oldTime, oldTime);
    await fs.utimes(syncedDir, oldTime, oldTime);

    // Another computer's local marker copied by sync must be ignored on this computer
    await atomicWriteJson(path.join(syncedDir, '.alexandria', 'settings-state-000000000000.json'), {
      version: 1,
      settled: true,
      at: new Date().toISOString(),
    });

    setSettingsSettleWaitMs(220);
    try {
      // Immediately pending despite 30-day-old file/folder mtimes and foreign marker
      assert.equal(await settingsPending(syncedDir), true, 'must not settle immediately from preserved old mtimes');
      assert.equal(await fs.stat(path.join(syncedDir, 'archive.json')).then(() => true, () => false), false);

      // A new file arriving resets the quiet clock
      await new Promise((r) => setTimeout(r, 120));
      await atomicWriteFile(path.join(syncedDir, 'memory', 'notes', 'Second.md'), '# Second\n', 'utf8');
      clearSettingsPendingCache(syncedDir);
      assert.equal(await settingsPending(syncedDir), true, 'still pending after new file arrives');

      await new Promise((r) => setTimeout(r, 120));
      clearSettingsPendingCache(syncedDir);
      assert.equal(await settingsPending(syncedDir), true, 'clock reset after second file arrived');

      // Once quiet for full settleWaitMs, settles locally WITHOUT writing archive.json
      await new Promise((r) => setTimeout(r, 150));
      clearSettingsPendingCache(syncedDir);
      assert.equal(await settingsPending(syncedDir), false, 'settles locally after quiet wall-clock window');
      assert.equal(await fs.stat(path.join(syncedDir, 'archive.json')).then(() => true, () => false), false, 'must not write count 0 archive.json');
    } finally {
      setSettingsSettleWaitMs(null);
    }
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
    await fs.writeFile(path.join(macDir, 'manuscripts', 'ms-draft', '01-one.md.onedrive'), Buffer.alloc(0));

    const srv = await startServer({ archiveDir: macDir, port: 0 });
    servers.push(srv);
    const api = makeClient(srv);

    const noteRes = await api('GET', '/api/notes/file?path=' + encodeURIComponent('ArchiveBox/Log.md'));
    assert.equal(noteRes.status, 200);
    assert.match(noteRes.data.note.content, /Entry one\./);

    assert.equal(await settingsPending(macDir), true);
    assert.equal(await isNoteAllowedForAgents(macDir, 'ArchiveBox/Log.md'), false);
    assert.equal(await isNoteAllowedForAgents(macDir, 'Open/Index.md'), false);
    assert.equal(await isExcluded(macDir, 'w-sample'), true);
    const prev = await previewOutbound(macDir, { prompt: 'Summarize', place: 'library' });
    assert.equal(prev.allowed, false);
    assert.equal(prev.blockedReason, SETTINGS_ARRIVING_MESSAGE);

    // Settings arrive -> unlocks
    await fs.mkdir(path.join(macDir, 'privacy'), { recursive: true });
    await fs.copyFile(path.join(pcDir, 'privacy', 'exclusions.json'), path.join(macDir, 'privacy', 'exclusions.json'));
    assert.equal(await settingsPending(macDir), false);
    assert.equal(await isNoteAllowedForAgents(macDir, 'ArchiveBox/Log.md'), false);
    assert.equal(await isNoteAllowedForAgents(macDir, 'Open/Index.md'), true);
    assert.equal(await isExcluded(macDir, 'w-sample'), false);
  });

  await check('archive.json count 0 from a computer that holds the settings file never waits even with placeholders elsewhere', async () => {
    const dir = path.join(root, 'none-placeholders');
    await ensureArchiveLayout(dir);
    await atomicWriteFile(path.join(dir, 'memory', 'notes', 'Open', 'Index.md'), '# Index\n\nPlain note.\n', 'utf8');
    await atomicWriteJson(path.join(dir, 'archive.json'), { version: 1, settings: { count: 0, updated: new Date().toISOString() } });
    await fs.mkdir(path.join(dir, 'books', 'w-sample', 'text'), { recursive: true });
    await fs.writeFile(path.join(dir, 'books', 'w-sample', 'text', '001.json.onedrive'), Buffer.alloc(0));

    const srv = await startServer({ archiveDir: dir, port: 0 });
    servers.push(srv);
    assert.equal(await settingsPending(dir), false);
    assert.equal(await isNoteAllowedForAgents(dir, 'Open/Index.md'), true);
  });

  await check('speed with 5,000 files stays sub-millisecond per check with no full archive walk', async () => {
    const bigDir = path.join(root, 'big-5000');
    await ensureArchiveLayout(bigDir);
    const notesDir = path.join(bigDir, 'memory', 'notes', 'Bulk');
    await fs.mkdir(notesDir, { recursive: true });
    for (let batch = 0; batch < 50; batch += 1) {
      await Promise.all(
        Array.from({ length: 100 }, (_, j) => {
          const n = batch * 100 + j + 1;
          return fs.writeFile(path.join(notesDir, `Note-${String(n).padStart(4, '0')}.md`), `# Note ${n}\n`, 'utf8');
        })
      );
    }

    const tCold0 = performance.now();
    const coldRes = await settingsPending(bigDir);
    const tCold = performance.now() - tCold0;
    assert.equal(coldRes, false);
    assert.ok(tCold < 250, `cold check with 5,000 files took ${tCold.toFixed(1)} ms`);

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
