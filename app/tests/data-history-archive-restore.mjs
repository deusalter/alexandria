#!/usr/bin/env node
// Whole-archive restore ("back to any day", part 2):
// - crash-safe atomic recovery journal (staging / mid-swap -> exact old state; committed -> exact new state)
// - next startup automatically recovers and reports which state (`endedIn: 'old'|'new'`)
// - two-computer proof: restoring the whole archive on Computer A does not look like a mass deletion to Computer B.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { startServer } from '../server/index.mjs';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { atomicWriteFile, atomicWriteJson, ensureDir } from '../server/fs-atomic.mjs';
import { captureArchiveSnapshot } from '../server/history/engine.mjs';
import { restoreArchiveToDaySafe } from '../server/history/restore.mjs';

let failed = 0;

async function check(name, fn) {
  try {
    await fn();
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed += 1;
    const msg = err && err.message ? err.message.replace(/\s+/g, ' ').trim() : String(err);
    console.log(`FAIL: ${name} — ${msg}`);
  }
}

async function apiJson(srv, method, urlPath, body = undefined) {
  const baseUrl = `http://${srv.host}:${srv.port}`;
  const headers = { Origin: baseUrl, 'X-Alexandria-Token': srv.token };
  let payload;
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const res = await fetch(`${baseUrl}${urlPath}`, { method, headers, body: payload });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {}
  return { status: res.status, json, text };
}

async function listRelFiles(root, prefix = '', skipDirs = new Set(['.alexandria', '.trash'])) {
  const out = new Map();
  let entries;
  try {
    entries = await fs.readdir(root, { withFileTypes: true });
  } catch (err) {
    if (err && err.code === 'ENOENT') return out;
    throw err;
  }
  for (const e of entries) {
    const rel = prefix ? `${prefix}/${e.name}` : e.name;
    const abs = path.join(root, e.name);
    if (e.isDirectory()) {
      if (!prefix && skipDirs.has(e.name)) continue;
      const sub = await listRelFiles(abs, rel, skipDirs);
      for (const [k, v] of sub) out.set(k, v);
    } else if (e.isFile()) {
      const st = await fs.stat(abs);
      out.set(rel, { abs, size: st.size, mtimeMs: st.mtimeMs });
    }
  }
  return out;
}

async function copyTree(src, dst) {
  await ensureDir(dst);
  const entries = await fs.readdir(src, { withFileTypes: true });
  for (const e of entries) {
    if (e.name === '.alexandria' || e.name === '.trash') continue;
    const s = path.join(src, e.name);
    const d = path.join(dst, e.name);
    if (e.isDirectory()) {
      await copyTree(s, d);
    } else if (e.isFile()) {
      await ensureDir(path.dirname(d));
      await fs.copyFile(s, d);
    }
  }
}

async function seedDay1Archive(dir) {
  await ensureArchiveLayout(dir);
  await ensureDir(path.join(dir, 'manuscripts', 'ms-sea'));
  await atomicWriteJson(path.join(dir, 'manuscripts', 'ms-sea', 'manuscript.json'), {
    id: 'ms-sea',
    title: 'Sea Notes',
    chapters: [{ n: 1, title: 'Harbour', file: '01-harbour.md' }],
  });
  await atomicWriteFile(path.join(dir, 'manuscripts', 'ms-sea', '01-harbour.md'), 'DAY1 CHAPTER TEXT\n', 'utf8');

  await ensureDir(path.join(dir, 'memory', 'notes'));
  await atomicWriteFile(path.join(dir, 'memory', 'notes', 'Note1.md'), 'DAY1 NOTE 1\n', 'utf8');
  await atomicWriteFile(path.join(dir, 'memory', 'notes', 'Note2.md'), 'DAY1 NOTE 2\n', 'utf8');
  await atomicWriteFile(path.join(dir, 'memory', 'notes', 'Note3.md'), 'DAY1 NOTE 3 UNCHANGED\n', 'utf8');

  await ensureDir(path.join(dir, 'memory', 'yours'));
  await atomicWriteFile(
    path.join(dir, 'memory', 'yours', '2026-12-18-day1.md'),
    '---\nid: h-2026-12-18\ntitle: Day 1\ndate: 2026-12-18\n---\n\nDAY1 MEMORY\n',
    'utf8'
  );

  await ensureDir(path.join(dir, 'books', 'w-moby'));
  await atomicWriteJson(path.join(dir, 'books', 'w-moby', 'meta.json'), {
    id: 'w-moby',
    title: 'Moby-Dick',
    author: 'Herman Melville',
  });
  await atomicWriteFile(path.join(dir, 'books', 'w-moby', 'source.epub'), Buffer.alloc(32 * 1024, 0x42));
}

const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-history-restore-'));

try {
  // 1. Whole-archive restore via HTTP preserves newer files by default, recreates deleted files, keeps book sources
  await check('POST /api/history/days/:id/restore restores Day 1, recreates deleted files, keeps newer files and checkpoints', async () => {
    const dir = path.join(tmpRoot, 'whole-restore');
    await seedDay1Archive(dir);
    const day1 = await captureArchiveSnapshot(dir, {
      auto: true,
      day: '2026-12-18',
      now: Date.parse('2026-12-18T10:00:00Z'),
      machineTag: 'win32-wr0001',
    });

    // Day 2 edits: modify chapter & Note1, delete Note2, add NewOnDay2
    await atomicWriteFile(path.join(dir, 'manuscripts', 'ms-sea', '01-harbour.md'), 'DAY2 CHAPTER TEXT\n', 'utf8');
    await atomicWriteFile(path.join(dir, 'memory', 'notes', 'Note1.md'), 'DAY2 NOTE 1\n', 'utf8');
    await fs.unlink(path.join(dir, 'memory', 'notes', 'Note2.md'));
    await atomicWriteFile(path.join(dir, 'memory', 'notes', 'NewOnDay2.md'), 'CREATED ON DAY 2\n', 'utf8');

    const srv = await startServer({ archiveDir: dir, port: 0 });
    try {
      const res = await apiJson(srv, 'POST', `/api/history/days/${encodeURIComponent(day1.id)}/restore`, {});
      assert.equal(res.status, 200);
      assert.equal(res.json.ok, true);
      assert.equal(res.json.endedIn, 'new');
      assert.equal(res.json.restoredFiles, 3, 'chapter, Note1, and deleted Note2 restored');
      assert.equal(res.json.keptNewerFiles, 1, 'NewOnDay2 kept by default');
      assert.ok(res.json.checkpointId, 'pre-restore checkpoint created');

      assert.equal(await fs.readFile(path.join(dir, 'manuscripts', 'ms-sea', '01-harbour.md'), 'utf8'), 'DAY1 CHAPTER TEXT\n');
      assert.equal(await fs.readFile(path.join(dir, 'memory', 'notes', 'Note1.md'), 'utf8'), 'DAY1 NOTE 1\n');
      assert.equal(await fs.readFile(path.join(dir, 'memory', 'notes', 'Note2.md'), 'utf8'), 'DAY1 NOTE 2\n');
      assert.equal(await fs.readFile(path.join(dir, 'memory', 'notes', 'NewOnDay2.md'), 'utf8'), 'CREATED ON DAY 2\n');
      assert.equal((await fs.stat(path.join(dir, 'books', 'w-moby', 'source.epub'))).size, 32 * 1024);

      // Overwritten Day 2 chapter is preserved in .trash/pre-history-restore-.../
      const preservedChapter = await fs.readFile(
        path.join(dir, ...res.json.preservedAt.split('/'), 'manuscripts', 'ms-sea', '01-harbour.md'),
        'utf8'
      );
      assert.equal(preservedChapter, 'DAY2 CHAPTER TEXT\n');

      const status = await apiJson(srv, 'GET', '/api/history/restore-status');
      assert.equal(status.status, 200);
      assert.equal(status.json.pendingRecovery, false);
      assert.equal(status.json.lastReport.endedIn, 'new');
      assert.ok(status.json.recentRestores.length >= 1);
    } finally {
      await srv.close();
    }
  });

  // 2. Crash halfway through whole-archive restore -> next startup cleanly rolls back to exact old state and says so
  await check('crash halfway through restore (mid-swap) recovers to exact old state on next startup and reports it', async () => {
    const dir = path.join(tmpRoot, 'crash-mid-swap');
    await seedDay1Archive(dir);
    const day1 = await captureArchiveSnapshot(dir, {
      auto: true,
      day: '2026-12-18',
      now: Date.parse('2026-12-18T10:00:00Z'),
      machineTag: 'win32-cr0001',
    });

    // Mutate 4 files on Day 2 (including deleting Note2 so rollback must remove recreated Note2!)
    await atomicWriteFile(path.join(dir, 'manuscripts', 'ms-sea', '01-harbour.md'), 'OLD DAY2 CHAPTER\n', 'utf8');
    await atomicWriteFile(path.join(dir, 'memory', 'notes', 'Note1.md'), 'OLD DAY2 NOTE 1\n', 'utf8');
    await fs.unlink(path.join(dir, 'memory', 'notes', 'Note2.md'));
    await atomicWriteFile(
      path.join(dir, 'memory', 'yours', '2026-12-18-day1.md'),
      '---\nid: h-2026-12-18\ntitle: Day 1\ndate: 2026-12-18\n---\n\nOLD DAY2 MEMORY\n',
      'utf8'
    );

    let crashed = false;
    try {
      await restoreArchiveToDaySafe(dir, day1.id, { _faultAfter: 'mid-swap' });
    } catch (err) {
      crashed = err && err.code === 'SIMULATED_CRASH';
    }
    assert.equal(crashed, true, 'simulated mid-swap crash must throw');

    // Confirm recovery journal exists on disk before restart
    const journalAbs = path.join(dir, '.trash', '.history-restore-in-progress.json');
    const journal = JSON.parse(await fs.readFile(journalAbs, 'utf8'));
    assert.equal(journal.phase, 'swapping');

    // Next server startup automatically detects & recovers back to exact OLD state!
    const srv = await startServer({ archiveDir: dir, port: 0 });
    try {
      const status = await apiJson(srv, 'GET', '/api/history/restore-status');
      assert.equal(status.status, 200);
      assert.equal(status.json.pendingRecovery, false);
      assert.equal(status.json.lastReport.recovered, true);
      assert.equal(status.json.lastReport.endedIn, 'old');
      assert.equal(status.json.lastReport.phaseAtCrash, 'swapping');

      // Every single file must be back in exact OLD (Day 2) state — zero half-restored mix!
      assert.equal(await fs.readFile(path.join(dir, 'manuscripts', 'ms-sea', '01-harbour.md'), 'utf8'), 'OLD DAY2 CHAPTER\n');
      assert.equal(await fs.readFile(path.join(dir, 'memory', 'notes', 'Note1.md'), 'utf8'), 'OLD DAY2 NOTE 1\n');
      assert.equal(
        await fs.stat(path.join(dir, 'memory', 'notes', 'Note2.md')).then(() => true).catch(() => false),
        false,
        'Note2 did not exist before interrupted restore, so rollback must leave it absent'
      );
      assert.match(await fs.readFile(path.join(dir, 'memory', 'yours', '2026-12-18-day1.md'), 'utf8'), /OLD DAY2 MEMORY/);
    } finally {
      await srv.close();
    }
  });

  // 3. Crash after commit (before cleanup) -> next startup finishes in exact new state and says so
  await check('crash after commit before cleanup recovers to exact new state on next startup and reports it', async () => {
    const dir = path.join(tmpRoot, 'crash-committed');
    await seedDay1Archive(dir);
    const day1 = await captureArchiveSnapshot(dir, {
      auto: true,
      day: '2026-12-18',
      now: Date.parse('2026-12-18T10:00:00Z'),
      machineTag: 'win32-cr0002',
    });

    await atomicWriteFile(path.join(dir, 'memory', 'notes', 'Note1.md'), 'EDITED BEFORE COMMIT CRASH\n', 'utf8');

    let crashed = false;
    try {
      await restoreArchiveToDaySafe(dir, day1.id, { _faultAfter: 'committed' });
    } catch (err) {
      crashed = err && err.code === 'SIMULATED_CRASH';
    }
    assert.equal(crashed, true);

    const srv = await startServer({ archiveDir: dir, port: 0 });
    try {
      const status = await apiJson(srv, 'GET', '/api/history/restore-status');
      assert.equal(status.status, 200);
      assert.equal(status.json.pendingRecovery, false);
      assert.equal(status.json.lastReport.recovered, true);
      assert.equal(status.json.lastReport.endedIn, 'new');
      assert.equal(status.json.lastReport.phaseAtCrash, 'committed');
      assert.equal(await fs.readFile(path.join(dir, 'memory', 'notes', 'Note1.md'), 'utf8'), 'DAY1 NOTE 1\n');
    } finally {
      await srv.close();
    }
  });

  // 4. Two-computer non-deletion proof: restoring on Computer A does NOT look like a mass deletion to Computer B
  await check('two-computer proof: whole-archive restore on Computer A causes zero deletions on Computer B', async () => {
    const dirA = path.join(tmpRoot, 'two-comp-A');
    const dirB = path.join(tmpRoot, 'two-comp-B');
    await seedDay1Archive(dirA);

    // Day 1 snapshot on A, synced to B
    const day1 = await captureArchiveSnapshot(dirA, {
      auto: true,
      day: '2026-12-18',
      now: Date.parse('2026-12-18T10:00:00Z'),
      machineTag: 'win32-compA1',
    });
    await copyTree(dirA, dirB);

    // Day 2: Computer A edits Note1 and creates FromA.md; Computer B edits Note2 and creates 3 notes
    await atomicWriteFile(path.join(dirA, 'memory', 'notes', 'Note1.md'), 'EDITED ON A\n', 'utf8');
    await atomicWriteFile(path.join(dirA, 'memory', 'notes', 'FromA.md'), 'CREATED ON A\n', 'utf8');

    await atomicWriteFile(path.join(dirB, 'memory', 'notes', 'Note2.md'), 'EDITED ON B\n', 'utf8');
    await atomicWriteFile(path.join(dirB, 'memory', 'notes', 'FromB-1.md'), 'CREATED ON B 1\n', 'utf8');
    await atomicWriteFile(path.join(dirB, 'memory', 'notes', 'FromB-2.md'), 'CREATED ON B 2\n', 'utf8');
    await atomicWriteFile(path.join(dirB, 'memory', 'notes', 'FromB-3.md'), 'CREATED ON B 3\n', 'utf8');

    // Sync both ways so A and B hold the exact same converged Day 2 state
    await copyTree(dirB, dirA);
    await copyTree(dirA, dirB);

    const beforeRestoreA = await listRelFiles(dirA);
    const unchangedMtimeBefore = beforeRestoreA.get('memory/notes/Note3.md').mtimeMs;

    // Computer A restores the whole archive back to Day 1
    const srvA = await startServer({ archiveDir: dirA, port: 0 });
    try {
      const res = await apiJson(srvA, 'POST', `/api/history/days/${encodeURIComponent(day1.id)}/restore`, {});
      assert.equal(res.status, 200);
      assert.equal(res.json.ok, true);
      assert.equal(res.json.removedFiles, 0, 'whole-archive restore must delete zero files by default');
      assert.equal(res.json.keptNewerFiles, 4, 'FromA and all 3 FromB notes must stay intact');
    } finally {
      await srvA.close();
    }

    const afterRestoreA = await listRelFiles(dirA);

    // Compute what a sync daemon (OneDrive/Dropbox/Syncthing) observes on Computer A:
    const deletedPaths = [];
    for (const rel of beforeRestoreA.keys()) {
      if (!afterRestoreA.has(rel)) deletedPaths.push(rel);
    }
    assert.deepEqual(deletedPaths, [], 'sync daemon must observe ZERO file deletions on Computer A');

    // Unchanged Note3.md was never rewritten (no spurious sync churn)
    assert.equal(
      afterRestoreA.get('memory/notes/Note3.md').mtimeMs,
      unchangedMtimeBefore,
      'unchanged files must not be touched during restore'
    );

    // Propagate Computer A's changes (creations/updates/deletions) to Computer B
    for (const [rel, info] of afterRestoreA) {
      const prev = beforeRestoreA.get(rel);
      if (!prev || prev.mtimeMs !== info.mtimeMs || prev.size !== info.size) {
        const dst = path.join(dirB, ...rel.split('/'));
        await ensureDir(path.dirname(dst));
        await fs.copyFile(info.abs, dst);
      }
    }
    for (const rel of deletedPaths) {
      await fs.unlink(path.join(dirB, ...rel.split('/'))).catch(() => {});
    }

    // Verify Computer B keeps ALL 3 of its own notes + FromA, receives restored Note1 & Note2,
    // and sees Computer A's restore record via GET /api/history/restore-status!
    assert.equal(await fs.readFile(path.join(dirB, 'memory', 'notes', 'FromB-1.md'), 'utf8'), 'CREATED ON B 1\n');
    assert.equal(await fs.readFile(path.join(dirB, 'memory', 'notes', 'FromB-2.md'), 'utf8'), 'CREATED ON B 2\n');
    assert.equal(await fs.readFile(path.join(dirB, 'memory', 'notes', 'FromB-3.md'), 'utf8'), 'CREATED ON B 3\n');
    assert.equal(await fs.readFile(path.join(dirB, 'memory', 'notes', 'FromA.md'), 'utf8'), 'CREATED ON A\n');
    assert.equal(await fs.readFile(path.join(dirB, 'memory', 'notes', 'Note1.md'), 'utf8'), 'DAY1 NOTE 1\n');
    assert.equal(await fs.readFile(path.join(dirB, 'memory', 'notes', 'Note2.md'), 'utf8'), 'DAY1 NOTE 2\n');

    const srvB = await startServer({ archiveDir: dirB, port: 0 });
    try {
      const statusB = await apiJson(srvB, 'GET', '/api/history/restore-status');
      assert.equal(statusB.status, 200);
      assert.ok(
        statusB.json.recentRestores.some((r) => r.snapshotId === day1.id && r.keepNewerFiles === true),
        'Computer B sees Computer A restore record via synced history/restores/'
      );
    } finally {
      await srvB.close();
    }
  });

  // 5. Damaged history object aborts BEFORE touching live files or creating a checkpoint, and staging crash recovers cleanly
  await check('corrupt object aborts with 409 untouched, and staging crash recovers cleanly to old state', async () => {
    const dir = path.join(tmpRoot, 'corrupt-and-staging');
    await seedDay1Archive(dir);
    const day1 = await captureArchiveSnapshot(dir, {
      auto: true,
      day: '2026-12-18',
      now: Date.parse('2026-12-18T10:00:00Z'),
      machineTag: 'win32-cs0001',
    });

    await atomicWriteFile(path.join(dir, 'memory', 'notes', 'Note1.md'), 'CURRENT LIVE TEXT\n', 'utf8');

    // Crash during staging -> next recovery returns exact old state and removes staging dir
    let crashed = false;
    try {
      await restoreArchiveToDaySafe(dir, day1.id, { _faultAfter: 'staging' });
    } catch (err) {
      crashed = err && err.code === 'SIMULATED_CRASH';
    }
    assert.equal(crashed, true);

    const srv = await startServer({ archiveDir: dir, port: 0 });
    try {
      const st = await apiJson(srv, 'GET', '/api/history/restore-status');
      assert.equal(st.status, 200);
      assert.equal(st.json.pendingRecovery, false);
      assert.equal(st.json.lastReport.recovered, true);
      assert.equal(st.json.lastReport.endedIn, 'old');
      assert.equal(st.json.lastReport.phaseAtCrash, 'staging');
      assert.equal(await fs.readFile(path.join(dir, 'memory', 'notes', 'Note1.md'), 'utf8'), 'CURRENT LIVE TEXT\n');

      // Now corrupt the stored object for Note1.md and verify restore refuses with 409 without creating a checkpoint
      const manifest = JSON.parse(
        await fs.readFile(path.join(dir, 'history', 'days', `${day1.id}.json`), 'utf8')
      );
      const note1Entry = manifest.files.find((f) => f.path === 'memory/notes/Note1.md');
      const objAbs = path.join(dir, 'history', 'objects', ...note1Entry.obj.split('/'));
      await fs.writeFile(objAbs, 'CORRUPTED BYTES\n', 'utf8');

      const daysBefore = (await apiJson(srv, 'GET', '/api/history/days')).json.days.length;
      const badRestore = await apiJson(srv, 'POST', `/api/history/days/${encodeURIComponent(day1.id)}/restore`, {});
      assert.equal(badRestore.status, 409);
      assert.equal(await fs.readFile(path.join(dir, 'memory', 'notes', 'Note1.md'), 'utf8'), 'CURRENT LIVE TEXT\n');
      const daysAfter = (await apiJson(srv, 'GET', '/api/history/days')).json.days.length;
      assert.equal(daysAfter, daysBefore, 'failed restore must not create a spurious checkpoint');
    } finally {
      await srv.close();
    }
  });
} finally {
  await fs.rm(tmpRoot, { recursive: true, force: true }).catch(() => {});
}

if (failed > 0) {
  console.error(`\n${failed} check(s) failed.`);
  process.exit(1);
}
console.log('\nAll data-history-archive-restore checks passed.');
