import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

import {
  atomicWriteFile,
  atomicWriteJson,
  cleanupStaleTempFiles,
  contentRevision,
  moveToTrash,
  resetAtomicFsHooks,
  setAtomicFsHooks,
} from '../server/fs-atomic.mjs';
import {
  createAnnotation,
  createManuscript,
  createMemoryEntry,
  deleteAnnotation,
  enqueueWrite,
  putState,
  restoreAnnotation,
  saveManuscriptChapter,
  updateAnnotation,
} from '../server/writes.mjs';
import { importHighlightsBuffer } from '../server/import/highlights.mjs';
import { ensureArchiveLayout, loadArchive } from '../server/archive.mjs';
import { startServer } from '../server/index.mjs';

const __filename = fileURLToPath(import.meta.url);

function makeCrashRecord(id, seq) {
  const chunk = `seq=${seq};word=alexandria;line=durability-verification-block;\n`;
  const payload = chunk.repeat(260); // ~16 KB per write
  const sha256 = crypto.createHash('sha256').update(`${seq}:${payload}`).digest('hex');
  return {
    id,
    date: '2026-12-21',
    surface: 'studio',
    agent: 'claude',
    prompt: `crash-seq-${seq}`,
    response: [payload.slice(0, 200)],
    seq,
    payload,
    sha256,
  };
}

function verifyCrashRecord(raw, expectedId, minSeq) {
  const parsed = JSON.parse(raw);
  assert.equal(parsed.id, expectedId, `Record id mismatch: expected ${expectedId}, got ${parsed.id}`);
  assert.ok(Number.isInteger(parsed.seq), `Non-integer seq: ${parsed.seq}`);
  assert.ok(parsed.seq >= minSeq, `Sequence regressed: ${parsed.seq} < ${minSeq}`);
  const expectedHash = crypto
    .createHash('sha256')
    .update(`${parsed.seq}:${parsed.payload}`)
    .digest('hex');
  assert.equal(parsed.sha256, expectedHash, `Checksum mismatch at seq=${parsed.seq}`);
  return parsed;
}

async function runCrashWorker(targetFile, startSeq) {
  const id = path.basename(targetFile, '.json');
  let seq = Number(startSeq) || 1;
  process.stdout.on('error', () => {});
  process.stdout.write('READY\n');
  while (true) {
    const record = makeCrashRecord(id, seq);
    await atomicWriteJson(targetFile, record);
    seq += 1;
  }
}

async function runRenameKillWorker(archiveDir, msId, stage) {
  setAtomicFsHooks({
    rename: async (src, dst) => {
      const dstBase = path.basename(dst);
      const srcBase = path.basename(src);
      if (stage === 'source-write' && dstBase === '01-door.md') {
        process.kill(process.pid, 'SIGKILL');
      }
      if (stage === 'move' && srcBase === '01-door.md' && dstBase === '01-gate.md') {
        process.kill(process.pid, 'SIGKILL');
      }
      if (stage === 'meta' && dstBase === 'manuscript.json') {
        process.kill(process.pid, 'SIGKILL');
      }
      return fs.rename(src, dst);
    },
  });
  await saveManuscriptChapter(archiveDir, msId, 1, {
    title: 'Gate',
    text: 'an hour of new writing',
  });
}

// Inline worker modes so tests/run.mjs does not need to exclude helper files.
const workerFlagIdx = process.argv.indexOf('--crash-worker');
const renameKillFlagIdx = process.argv.indexOf('--rename-kill-worker');
if (workerFlagIdx !== -1) {
  const targetFile = process.argv[workerFlagIdx + 1];
  const startSeq = process.argv[workerFlagIdx + 2] || '1';
  if (!targetFile) {
    console.error('Missing target file for --crash-worker');
    process.exit(2);
  }
  runCrashWorker(targetFile, startSeq).catch((err) => {
    console.error(err);
    process.exit(1);
  });
} else if (renameKillFlagIdx !== -1) {
  const archiveDir = process.argv[renameKillFlagIdx + 1];
  const msId = process.argv[renameKillFlagIdx + 2];
  const stage = process.argv[renameKillFlagIdx + 3];
  runRenameKillWorker(archiveDir, msId, stage).catch((err) => {
    console.error(err);
    process.exit(1);
  });
} else {
  runSuite().catch((err) => {
    console.error(err);
    console.log('failed: 1');
    process.exitCode = 1;
  });
}

function parseCliOptions(argv) {
  let kills = 60;
  let concurrency = 4;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--kills' && argv[i + 1]) {
      kills = Math.max(1, parseInt(argv[++i], 10) || 60);
    } else if (arg.startsWith('--kills=')) {
      kills = Math.max(1, parseInt(arg.slice('--kills='.length), 10) || 60);
    } else if (arg === '--concurrency' && argv[i + 1]) {
      concurrency = Math.max(1, parseInt(argv[++i], 10) || 4);
    } else if (arg.startsWith('--concurrency=')) {
      concurrency = Math.max(1, parseInt(arg.slice('--concurrency='.length), 10) || 4);
    }
  }
  return { kills, concurrency: Math.min(concurrency, kills) };
}

function makeFsErr(code, message) {
  const err = new Error(message || code);
  err.code = code;
  return err;
}

async function listTmpFiles(dir) {
  try {
    const entries = await fs.readdir(dir);
    return entries.filter((name) => name.endsWith('.tmp'));
  } catch (err) {
    if (err && err.code === 'ENOENT') return [];
    throw err;
  }
}

async function fileExists(filePath) {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function seedMinimalBook(archiveDir, workId = 'w-test-book', textId = 't-test-book-1') {
  const bookDir = path.join(archiveDir, 'books', workId);
  await fs.mkdir(path.join(bookDir, 'text'), { recursive: true });
  await atomicWriteJson(path.join(bookDir, 'meta.json'), {
    id: workId,
    title: 'Test Book',
    author: 'Test Author',
    textIds: [textId],
    anchorTexts: [textId],
  });
  await atomicWriteJson(path.join(bookDir, 'text', '001.json'), {
    id: textId,
    n: 1,
    title: 'Chapter 1',
    blocks: [{ id: `${textId}:1`, kind: 'p', text: 'The river ran past the stone quay.' }],
    footnotes: [],
  });
}

async function runSingleCrashSlot(targetFile, expectedId, killCount) {
  let lastSeq = 0;
  let totalSaves = 0;

  await atomicWriteJson(targetFile, makeCrashRecord(expectedId, 0));

  for (let k = 0; k < killCount; k++) {
    const child = spawn(
      process.execPath,
      [__filename, '--crash-worker', targetFile, String(lastSeq + 1)],
      { stdio: ['ignore', 'pipe', 'pipe'] }
    );

    let stderrBuf = '';
    child.stderr.on('data', (chunk) => {
      stderrBuf += chunk.toString('utf8');
    });

    await new Promise((resolve) => {
      let settled = false;
      let stdoutBuf = '';
      const finish = () => {
        if (settled) return;
        settled = true;
        clearTimeout(fallbackTimer);
        resolve();
      };
      const fallbackTimer = setTimeout(finish, 2000);
      child.stdout.on('data', (chunk) => {
        stdoutBuf += chunk.toString('utf8');
        if (stdoutBuf.includes('READY')) finish();
      });
      child.once('exit', finish);
      child.once('error', finish);
    });

    const jitterMs = Math.floor(Math.random() * 18);
    if (jitterMs > 0) {
      await new Promise((r) => setTimeout(r, jitterMs));
    }

    await new Promise((resolve) => {
      if (child.exitCode !== null || child.signalCode !== null) {
        resolve();
        return;
      }
      child.once('close', resolve);
      try {
        child.kill('SIGKILL');
      } catch {
        resolve();
      }
    });

    let raw;
    try {
      raw = await fs.readFile(targetFile, 'utf8');
    } catch (err) {
      throw new Error(
        `Target file missing or unreadable after kill #${k + 1} (${expectedId}): ${err.message} (stderr: ${stderrBuf})`
      );
    }

    const parsed = verifyCrashRecord(raw, expectedId, lastSeq);
    totalSaves += parsed.seq - lastSeq;
    lastSeq = parsed.seq;
  }

  return { kills: killCount, saves: totalSaves, finalSeq: lastSeq };
}

async function runSuite() {
  const { kills, concurrency } = parseCliOptions(process.argv.slice(2));
  const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-durability-test-'));
  let failed = 0;

  async function check(name, fn) {
    try {
      const detail = await fn();
      console.log(`PASS: ${name}${detail ? ` (${detail})` : ''}`);
    } catch (err) {
      failed += 1;
      const msg = err && err.message ? err.message.replace(/\s+/g, ' ').trim() : String(err);
      console.log(`FAIL: ${name} — ${msg}`);
    } finally {
      resetAtomicFsHooks();
    }
  }

  try {
    // 1. fsync ordering & atomic write contract
    await check('atomicWriteFile opens exclusively, writes all, fsyncs before close, then renames', async () => {
      const dir = path.join(tmpRoot, 'order-check');
      const target = path.join(dir, 'chapter.md');
      const events = [];

      await atomicWriteFile(target, 'Hello durable world.\n', 'utf8', {
        fsOps: {
          mkdir: async (p, o) => {
            events.push('mkdir');
            return fs.mkdir(p, o);
          },
          open: async (p, flags, mode) => {
            events.push(`open:${flags}`);
            assert.equal(flags, 'wx', 'Temp file must be opened with wx');
            assert.equal(path.dirname(p), dir, 'Temp file must be in same directory');
            return fs.open(p, flags, mode);
          },
          writeAll: async (fh, buf) => {
            events.push(`writeAll:${buf.length}`);
            let offset = 0;
            while (offset < buf.length) {
              const { bytesWritten } = await fh.write(buf, offset, buf.length - offset, null);
              offset += bytesWritten;
            }
          },
          sync: async (fh) => {
            events.push('sync');
            return fh.sync();
          },
          close: async (fh) => {
            events.push('close');
            return fh.close();
          },
          rename: async (src, dst) => {
            events.push('rename');
            return fs.rename(src, dst);
          },
          syncDir: async () => {
            events.push('syncDir');
          },
        },
      });

      assert.deepEqual(events, [
        'mkdir',
        'open:wx',
        'writeAll:21',
        'sync',
        'close',
        'rename',
        'syncDir',
      ]);
      assert.equal(await fs.readFile(target, 'utf8'), 'Hello durable world.\n');
      assert.deepEqual(await listTmpFiles(dir), []);
    });

    // 2. Crash-kill stress test with real OS SIGKILL mid-save
    await check(`crash-kill test (${kills} hard SIGKILLs mid-save, 0 corruptions)`, async () => {
      const crashArchive = path.join(tmpRoot, 'crash-archive');
      await ensureArchiveLayout(crashArchive);
      const summonsDir = path.join(crashArchive, 'summons');

      const basePerSlot = Math.floor(kills / concurrency);
      const remainder = kills % concurrency;
      const slotPromises = [];

      for (let s = 0; s < concurrency; s++) {
        const slotKills = basePerSlot + (s < remainder ? 1 : 0);
        const id = `s-crash-${String(s).padStart(2, '0')}`;
        const targetFile = path.join(summonsDir, `${id}.json`);
        slotPromises.push(runSingleCrashSlot(targetFile, id, slotKills));
      }

      const results = await Promise.all(slotPromises);
      const totalKills = results.reduce((sum, r) => sum + r.kills, 0);
      const totalSaves = results.reduce((sum, r) => sum + r.saves, 0);
      assert.equal(totalKills, kills);

      const naturalTmp = await listTmpFiles(summonsDir);

      // Also plant half-written saves: loading ignores them, and opening the archive again deletes none of them.
      const plantedSummonTmp = path.join(summonsDir, '.s-crash-00.json.99999999.deadbeef0001.tmp');
      const plantedNoteTmp = path.join(crashArchive, 'notes', '.w-test.jsonl.99999999.deadbeef0002.tmp');
      await fs.writeFile(plantedSummonTmp, '{half-written', 'utf8');
      await fs.writeFile(plantedNoteTmp, '{"broken', 'utf8');

      const loaded = await loadArchive(crashArchive);
      assert.equal(loaded.summons.length, concurrency, `Expected ${concurrency} summons loaded, got ${loaded.summons.length}`);
      for (let s = 0; s < concurrency; s++) {
        const id = `s-crash-${String(s).padStart(2, '0')}`;
        assert.ok(loaded.summons.some((item) => item.id === id), `Missing summon ${id} after crash kills`);
      }

      await ensureArchiveLayout(crashArchive);
      await cleanupStaleTempFiles(crashArchive, { maxAgeMs: 0 });
      assert.equal(await fs.readFile(plantedSummonTmp, 'utf8'), '{half-written', 'An unfinished save that differs from its file stays');
      assert.equal(await fs.readFile(plantedNoteTmp, 'utf8'), '{"broken', 'An unfinished save without its file stays');

      return `kills=${totalKills}, saves=${totalSaves}, natural_tmp=${naturalTmp.length}, corruptions=0`;
    });

    // 3. Two windows editing one chapter (optimistic concurrency + HTTP 409)
    await check('two windows editing one chapter detect stale baseRevision with 409', async () => {
      const archive = path.join(tmpRoot, 'two-windows');
      await ensureArchiveLayout(archive);

      const { manuscript } = await createManuscript(archive, { title: 'The Salt Ledger', kind: 'novel' });
      const initialText = 'First draft paragraph.\n\nSecond paragraph.';
      const r1Save = await saveManuscriptChapter(archive, manuscript.id, 1, {
        title: 'Low Tide',
        text: initialText,
      });
      const r1 = r1Save.revision;
      assert.equal(r1, contentRevision(initialText));

      // Window A saves with baseRevision R1 -> succeeds with R2.
      const windowAText = 'Window A edited the opening carefully.\n\nSecond paragraph.';
      const r2Save = await saveManuscriptChapter(archive, manuscript.id, 1, {
        title: 'Low Tide',
        text: windowAText,
        baseRevision: r1,
      });
      const r2 = r2Save.revision;
      assert.notEqual(r2, r1);
      assert.equal(r2, contentRevision(windowAText));

      // Window B saves with stale baseRevision R1 -> rejected with 409 and conflict metadata.
      const windowBText = 'Window B stale overwrite attempt.';
      let conflictErr = null;
      try {
        await saveManuscriptChapter(archive, manuscript.id, 1, {
          title: 'Low Tide',
          text: windowBText,
          baseRevision: r1,
        });
      } catch (err) {
        conflictErr = err;
      }
      assert.ok(conflictErr, 'Expected 409 conflict error for Window B');
      assert.equal(conflictErr.statusCode, 409);
      assert.equal(conflictErr.conflict, true);
      assert.equal(conflictErr.currentRevision, r2);
      assert.equal(conflictErr.currentText, windowAText);
      assert.equal(conflictErr.message, 'This chapter changed since you opened it.');

      // Verify Window A's text is intact on disk.
      const chPath = path.join(archive, 'manuscripts', manuscript.id, r2Save.chapter.file);
      assert.equal(await fs.readFile(chPath, 'utf8'), windowAText);

      // Verify expectedRevision alias behaves the same.
      await assert.rejects(
        () =>
          saveManuscriptChapter(archive, manuscript.id, 1, {
            text: windowBText,
            expectedRevision: r1,
          }),
        (err) => err && err.statusCode === 409 && err.conflict === true && err.currentRevision === r2
      );

      // Verify baseRevision: null succeeds for a new chapter and conflicts once it exists.
      const ch2New = await saveManuscriptChapter(archive, manuscript.id, 2, {
        title: 'High Tide',
        text: 'Brand new chapter two.',
        baseRevision: null,
      });
      assert.equal(ch2New.revision, contentRevision('Brand new chapter two.'));
      await assert.rejects(
        () =>
          saveManuscriptChapter(archive, manuscript.id, 2, {
            text: 'Second creator racing on chapter two.',
            baseRevision: null,
          }),
        (err) => err && err.statusCode === 409 && err.conflict === true
      );

      // Verify HTTP endpoint returns 409 with conflict metadata and keeps disk intact.
      const srv = await startServer({ archiveDir: archive, port: 0, host: '127.0.0.1' });
      try {
        const res = await fetch(
          `http://127.0.0.1:${srv.port}/api/manuscripts/${encodeURIComponent(manuscript.id)}/chapters/1`,
          {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json', 'X-Alexandria-Token': srv.token },
            body: JSON.stringify({ title: 'Low Tide', text: 'Stale HTTP save', baseRevision: r1 }),
          }
        );
        assert.equal(res.status, 409);
        const body = await res.json();
        assert.equal(body.error, 'This chapter changed since you opened it.');
        assert.equal(body.conflict, true);
        assert.equal(body.currentRevision, r2);
        assert.equal(body.currentText, windowAText);
        assert.equal(await fs.readFile(chPath, 'utf8'), windowAText);

        // Over HTTP without baseRevision: replaced text is backed up into .trash/ before overwriting.
        const unguardedRes = await fetch(
          `http://127.0.0.1:${srv.port}/api/manuscripts/${encodeURIComponent(manuscript.id)}/chapters/1`,
          {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json', 'X-Alexandria-Token': srv.token },
            body: JSON.stringify({ title: 'Low Tide', text: 'from window 2' }),
          }
        );
        assert.equal(unguardedRes.status, 200);
        const unguardedJson = await unguardedRes.json();
        assert.equal(unguardedJson.revision, contentRevision('from window 2'));
        assert.equal(await fs.readFile(chPath, 'utf8'), 'from window 2');

        const trashFiles = await fs.readdir(path.join(archive, '.trash'));
        let foundBackup = false;
        for (const tf of trashFiles) {
          const content = await fs.readFile(path.join(archive, '.trash', tf), 'utf8');
          if (content === windowAText) {
            foundBackup = true;
            break;
          }
        }
        assert.ok(foundBackup, 'Expected replaced chapter text to be backed up in .trash when no baseRevision is sent');
      } finally {
        await srv.close();
      }
    });

    // 4. Concurrent parallel writes never lose updates
    await check('parallel writes serialize annotations, state keys, chapters, memory, and manuscripts', async () => {
      const archive = path.join(tmpRoot, 'parallel-writes');
      await ensureArchiveLayout(archive);
      await seedMinimalBook(archive, 'w-par', 't-par-1');

      // 20 simultaneous annotations
      const annResults = await Promise.all(
        Array.from({ length: 20 }, (_, i) =>
          createAnnotation(archive, {
            textId: 't-par-1',
            block: 1,
            quote: `river-${i}`,
            kind: 'note',
            note: `Parallel note ${i}`,
          })
        )
      );
      const annIds = new Set(annResults.map((r) => r.annotation.id));
      assert.equal(annIds.size, 20, `Expected 20 unique annotation ids, got ${annIds.size}`);

      const notesRaw = await fs.readFile(path.join(archive, 'notes', 'w-par.jsonl'), 'utf8');
      const noteLines = notesRaw.split('\n').filter((l) => l.trim());
      assert.equal(noteLines.length, 20, `Expected 20 lines in jsonl, got ${noteLines.length}`);
      const parsedNotes = noteLines.map((l) => JSON.parse(l));
      for (let i = 0; i < 20; i++) {
        assert.ok(parsedNotes.some((n) => n.note === `Parallel note ${i}`), `Lost annotation ${i}`);
      }

      // 20 simultaneous distinct state keys
      await Promise.all(
        Array.from({ length: 20 }, (_, i) =>
          putState(archive, { key: `k_${i}`, value: { idx: i, ok: true } })
        )
      );
      const stateJson = JSON.parse(await fs.readFile(path.join(archive, 'state.json'), 'utf8'));
      for (let i = 0; i < 20; i++) {
        assert.deepEqual(stateJson[`k_${i}`], { idx: i, ok: true }, `Lost state key k_${i}`);
      }

      // 10 simultaneous distinct chapters in the same manuscript
      const { manuscript } = await createManuscript(archive, { title: 'Parallel Book', kind: 'novel' });
      await Promise.all(
        Array.from({ length: 10 }, (_, i) =>
          saveManuscriptChapter(archive, manuscript.id, i + 1, {
            title: `Part ${i + 1}`,
            text: `Chapter ${i + 1} has exactly six words.`,
          })
        )
      );
      const msMeta = JSON.parse(
        await fs.readFile(path.join(archive, 'manuscripts', manuscript.id, 'manuscript.json'), 'utf8')
      );
      assert.equal(msMeta.chapters.length, 10, `Expected 10 chapters, got ${msMeta.chapters.length}`);
      assert.equal(msMeta.words, 60, `Expected 60 total words, got ${msMeta.words}`);

      // 6 simultaneous saves to the same chapter (no baseRevision)
      const variants = Array.from({ length: 6 }, (_, i) => `Variant ${i} ` + 'word '.repeat(i + 2));
      await Promise.all(
        variants.map((text) =>
          saveManuscriptChapter(archive, manuscript.id, 1, { title: 'Part 1', text })
        )
      );
      const ch1Disk = await fs.readFile(
        path.join(archive, 'manuscripts', manuscript.id, '01-part-1.md'),
        'utf8'
      );
      assert.ok(variants.includes(ch1Disk), 'Final chapter text must be one complete variant');

      // 6 simultaneous memory entries with identical date and title
      const memResults = await Promise.all(
        Array.from({ length: 6 }, (_, i) =>
          createMemoryEntry(archive, {
            date: '2026-12-21',
            title: 'Same Title',
            body: `Memory body ${i}`,
          })
        )
      );
      assert.equal(new Set(memResults.map((m) => m.entry.id)).size, 6);
      assert.equal(new Set(memResults.map((m) => m.entry.source)).size, 6);

      // 6 simultaneous manuscripts with identical title
      const msResults = await Promise.all(
        Array.from({ length: 6 }, () => createManuscript(archive, { title: 'Duplicate Title', kind: 'essay' }))
      );
      assert.equal(new Set(msResults.map((m) => m.manuscript.id)).size, 6);
    });

    // 5. Full disk (ENOSPC / EDQUOT)
    await check('full disk (ENOSPC/EDQUOT) returns 507, preserves previous file, and leaves no .tmp', async () => {
      const archive = path.join(tmpRoot, 'full-disk');
      await ensureArchiveLayout(archive);
      const target = path.join(archive, 'state.json');
      const original = JSON.stringify({ theme: 'mordant' }, null, 2) + '\n';
      await atomicWriteFile(target, original, 'utf8');

      // ENOSPC during writeAll
      setAtomicFsHooks({
        writeAll: async () => {
          throw makeFsErr('ENOSPC', 'no space left on device');
        },
      });
      await assert.rejects(
        () => atomicWriteFile(target, '{"theme":"broken"}\n', 'utf8'),
        (err) =>
          err &&
          err.statusCode === 507 &&
          err.message === 'Disk is full. Your changes were not saved; free space and try again.'
      );
      assert.equal(await fs.readFile(target, 'utf8'), original);
      assert.deepEqual(await listTmpFiles(archive), []);

      // ENOSPC during sync
      setAtomicFsHooks({
        sync: async () => {
          throw makeFsErr('ENOSPC', 'no space left during fsync');
        },
      });
      await assert.rejects(
        () => atomicWriteFile(target, '{"theme":"broken2"}\n', 'utf8'),
        (err) =>
          err &&
          err.statusCode === 507 &&
          err.message === 'Disk is full. Your changes were not saved; free space and try again.'
      );
      assert.equal(await fs.readFile(target, 'utf8'), original);
      assert.deepEqual(await listTmpFiles(archive), []);

      // EDQUOT during writeAll
      setAtomicFsHooks({
        writeAll: async () => {
          throw makeFsErr('EDQUOT', 'disk quota exceeded');
        },
      });
      await assert.rejects(
        () => atomicWriteFile(target, '{"theme":"quota"}\n', 'utf8'),
        (err) =>
          err &&
          err.statusCode === 507 &&
          err.message === 'Disk is full. Your changes were not saved; free space and try again.'
      );
      assert.equal(await fs.readFile(target, 'utf8'), original);
      assert.deepEqual(await listTmpFiles(archive), []);

      // ENOSPC during rename fails immediately without retrying
      let renameAttempts = 0;
      setAtomicFsHooks({
        rename: async () => {
          renameAttempts += 1;
          throw makeFsErr('ENOSPC', 'no space left on rename');
        },
      });
      await assert.rejects(
        () => atomicWriteFile(target, '{"theme":"rename-full"}\n', 'utf8'),
        (err) => err && err.statusCode === 507
      );
      assert.equal(renameAttempts, 1, `ENOSPC must fail immediately, got ${renameAttempts} rename attempts`);
      assert.equal(await fs.readFile(target, 'utf8'), original);
      assert.deepEqual(await listTmpFiles(archive), []);

      // Verify HTTP endpoint translates ENOSPC into 507 JSON error
      resetAtomicFsHooks();
      const srv = await startServer({ archiveDir: archive, port: 0, host: '127.0.0.1' });
      try {
        setAtomicFsHooks({
          writeAll: async () => {
            throw makeFsErr('ENOSPC', 'disk full');
          },
        });
        const res = await fetch(`http://127.0.0.1:${srv.port}/api/state`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json', 'X-Alexandria-Token': srv.token },
          body: JSON.stringify({ key: 'theme', value: 'night' }),
        });
        assert.equal(res.status, 507);
        const body = await res.json();
        assert.equal(body.error, 'Disk is full. Your changes were not saved; free space and try again.');
        assert.equal(await fs.readFile(target, 'utf8'), original);
        assert.deepEqual(await listTmpFiles(archive), []);
      } finally {
        resetAtomicFsHooks();
        await srv.close();
      }
    });

    // 6. Read-only folder (EROFS, persistent EACCES/EPERM, real chmod 0o555 on POSIX)
    await check('read-only folder (EROFS, EACCES, EPERM) returns 403, preserves file, leaves no .tmp', async () => {
      const dir = path.join(tmpRoot, 'readonly-dir');
      await fs.mkdir(dir, { recursive: true });
      const target = path.join(dir, 'chapter.md');
      const original = 'Preserved chapter words.\n';
      await atomicWriteFile(target, original, 'utf8');

      // EROFS on open -> fails immediately with 403
      setAtomicFsHooks({
        open: async () => {
          throw makeFsErr('EROFS', 'read-only file system');
        },
      });
      await assert.rejects(
        () => atomicWriteFile(target, 'New words', 'utf8'),
        (err) =>
          err &&
          err.statusCode === 403 &&
          err.message === 'Archive folder is read-only. Your changes were not saved.'
      );
      assert.equal(await fs.readFile(target, 'utf8'), original);
      assert.deepEqual(await listTmpFiles(dir), []);

      // EROFS on rename -> fails immediately (1 attempt, zero retries)
      let erofsRenameAttempts = 0;
      setAtomicFsHooks({
        rename: async () => {
          erofsRenameAttempts += 1;
          throw makeFsErr('EROFS', 'read-only file system');
        },
      });
      await assert.rejects(
        () => atomicWriteFile(target, 'New words', 'utf8'),
        (err) =>
          err &&
          err.statusCode === 403 &&
          err.message === 'Archive folder is read-only. Your changes were not saved.'
      );
      assert.equal(erofsRenameAttempts, 1, `EROFS must not retry rename, got ${erofsRenameAttempts}`);
      assert.equal(await fs.readFile(target, 'utf8'), original);
      assert.deepEqual(await listTmpFiles(dir), []);

      // Persistent EACCES on rename -> 403 after retries, temp cleaned up
      let eaccesAttempts = 0;
      setAtomicFsHooks({
        sleep: async () => {},
        rename: async () => {
          eaccesAttempts += 1;
          throw makeFsErr('EACCES', 'permission denied');
        },
      });
      await assert.rejects(
        () => atomicWriteFile(target, 'New words', 'utf8', { maxRenameAttempts: 4 }),
        (err) =>
          err &&
          err.statusCode === 403 &&
          err.message === 'chapter.md cannot be written right now (permission denied or locked by another program). Your changes were not saved; try again in a moment.'
      );
      assert.equal(eaccesAttempts, 4);
      assert.equal(await fs.readFile(target, 'utf8'), original);
      assert.deepEqual(await listTmpFiles(dir), []);

      // Persistent EPERM on rename -> 403, temp cleaned up
      setAtomicFsHooks({
        sleep: async () => {},
        rename: async () => {
          throw makeFsErr('EPERM', 'operation not permitted');
        },
      });
      await assert.rejects(
        () => atomicWriteFile(target, 'New words', 'utf8', { maxRenameAttempts: 3 }),
        (err) =>
          err &&
          err.statusCode === 403 &&
          err.message === 'chapter.md cannot be written right now (permission denied or locked by another program). Your changes were not saved; try again in a moment.'
      );
      assert.equal(await fs.readFile(target, 'utf8'), original);
      assert.deepEqual(await listTmpFiles(dir), []);

      resetAtomicFsHooks();

      // Real chmod 0o555 check on POSIX (skipped on Windows or when running as root).
      if (process.platform !== 'win32' && (!process.getuid || process.getuid() !== 0)) {
        const roDir = path.join(tmpRoot, 'posix-ro');
        await fs.mkdir(roDir, { recursive: true });
        const roFile = path.join(roDir, 'notes.md');
        await atomicWriteFile(roFile, original, 'utf8');
        await fs.chmod(roDir, 0o555);
        try {
          await assert.rejects(
            () => atomicWriteFile(roFile, 'Should fail', 'utf8'),
            (err) => err && err.statusCode === 403
          );
          assert.equal(await fs.readFile(roFile, 'utf8'), original);
          assert.deepEqual(await listTmpFiles(roDir), []);
        } finally {
          await fs.chmod(roDir, 0o755);
        }
      }
    });

    // 7. OneDrive / iCloud transient locks and external edits underneath
    await check('OneDrive/iCloud transient rename locks retry and external disk edits are never clobbered', async () => {
      const archive = path.join(tmpRoot, 'cloud-sync');
      await ensureArchiveLayout(archive);
      await seedMinimalBook(archive, 'w-cloud', 't-cloud-1');

      // 7a. Transient EBUSY/EPERM lock on rename for 3 attempts -> succeeds on attempt 4
      const lockFile = path.join(archive, 'sync-target.txt');
      await atomicWriteFile(lockFile, 'before-sync', 'utf8');
      let attempts = 0;
      const transientErrors = ['EBUSY', 'EPERM', 'EACCES'];
      setAtomicFsHooks({
        rename: async (src, dst) => {
          attempts += 1;
          if (attempts <= 3) {
            throw makeFsErr(transientErrors[attempts - 1], 'file locked by cloud sync');
          }
          return fs.rename(src, dst);
        },
      });
      await atomicWriteFile(lockFile, 'after-sync', 'utf8', { retryBaseMs: 5 });
      resetAtomicFsHooks();
      assert.equal(attempts, 4, `Expected 4 rename attempts, got ${attempts}`);
      assert.equal(await fs.readFile(lockFile, 'utf8'), 'after-sync');
      assert.deepEqual(await listTmpFiles(archive), []);

      // 7b. External chapter .md edit underneath -> stale baseRevision gets 409 and preserves external edit
      const { manuscript } = await createManuscript(archive, { title: 'Cloud Novel', kind: 'novel' });
      const chSave = await saveManuscriptChapter(archive, manuscript.id, 1, {
        title: 'Harbour',
        text: 'Draft written on laptop.',
      });
      const chPath = path.join(archive, 'manuscripts', manuscript.id, chSave.chapter.file);
      const externalText = 'Draft edited on another machine and synced via OneDrive.';
      await fs.writeFile(chPath, externalText, 'utf8');

      await assert.rejects(
        () =>
          saveManuscriptChapter(archive, manuscript.id, 1, {
            title: 'Harbour',
            text: 'Stale edit from first machine.',
            baseRevision: chSave.revision,
          }),
        (err) =>
          err &&
          err.statusCode === 409 &&
          err.conflict === true &&
          err.currentText === externalText &&
          err.currentRevision === contentRevision(externalText)
      );
      assert.equal(await fs.readFile(chPath, 'utf8'), externalText);

      // 7c. External append to notes/<work>.jsonl -> createAnnotation preserves it
      const notesPath = path.join(archive, 'notes', 'w-cloud.jsonl');
      const externalNote = {
        id: 'a-005',
        date: '2026-12-20',
        kind: 'note',
        workId: 'w-cloud',
        textId: 't-cloud-1',
        target: 't-cloud-1:1',
        targetType: 'block',
        quote: 'stone quay',
        start: 0,
        end: 10,
        note: 'Synced from iCloud',
        motifs: [],
        links: [],
      };
      await fs.writeFile(notesPath, JSON.stringify(externalNote) + '\n', 'utf8');

      const created = await createAnnotation(archive, {
        textId: 't-cloud-1',
        block: 1,
        quote: 'river ran',
        kind: 'mark',
        note: 'Added locally',
      });
      assert.match(created.annotation.id, /^a-006-[0-9a-f]{8}$/, 'Should count on past externally synced a-005');
      const lines = (await fs.readFile(notesPath, 'utf8'))
        .split('\n')
        .filter((l) => l.trim())
        .map((l) => JSON.parse(l));
      assert.equal(lines.length, 2);
      assert.ok(lines.some((n) => n.id === 'a-005' && n.note === 'Synced from iCloud'));
      assert.ok(lines.some((n) => n.id === created.annotation.id && n.note === 'Added locally'));

      // 7d. External edit to state.json -> putState preserves external key
      const statePath = path.join(archive, 'state.json');
      await fs.writeFile(statePath, JSON.stringify({ syncedFromOtherDevice: true, theme: 'vellum' }) + '\n', 'utf8');
      const { state } = await putState(archive, { key: 'lastPlace', value: '#studio' });
      assert.equal(state.syncedFromOtherDevice, true);
      assert.equal(state.theme, 'vellum');
      assert.equal(state.lastPlace, '#studio');
    });

    // 8. Never delete user files: move to <archive>/.trash/
    await check('deleting last annotation and renaming a chapter move old files to .trash', async () => {
      const archive = path.join(tmpRoot, 'trash-archive');
      await ensureArchiveLayout(archive);
      await seedMinimalBook(archive, 'w-trash', 't-trash-1');

      // 8a. Delete last annotation in notes/<work>.jsonl
      const { annotation } = await createAnnotation(archive, {
        textId: 't-trash-1',
        block: 1,
        quote: 'stone quay',
        kind: 'note',
        note: 'Keep me in trash if deleted',
      });
      const notesPath = path.join(archive, 'notes', 'w-trash.jsonl');
      const originalNotesRaw = await fs.readFile(notesPath, 'utf8');

      await deleteAnnotation(archive, annotation.id);
      assert.equal(await fileExists(notesPath), false, 'Original jsonl should be moved out of notes/');

      const trashDir = path.join(archive, '.trash');
      const trashAfterNote = await fs.readdir(trashDir);
      const trashedNote = trashAfterNote.find((f) => f.endsWith('w-trash.jsonl'));
      assert.ok(trashedNote, `Expected trashed notes file in .trash, got: ${trashAfterNote.join(', ')}`);
      assert.equal(await fs.readFile(path.join(trashDir, trashedNote), 'utf8'), originalNotesRaw);

      // 8b. Rename chapter by changing title
      const { manuscript } = await createManuscript(archive, { title: 'Rename Book', kind: 'novel' });
      const v1Text = 'Original chapter one text before rename.';
      const ch1 = await saveManuscriptChapter(archive, manuscript.id, 1, {
        title: 'Old Heading',
        text: v1Text,
      });
      const oldMdPath = path.join(archive, 'manuscripts', manuscript.id, ch1.chapter.file);
      assert.equal(ch1.chapter.file, '01-old-heading.md');
      assert.equal(await fileExists(oldMdPath), true);

      const v2Text = 'Updated chapter one text after rename.';
      const ch1Renamed = await saveManuscriptChapter(archive, manuscript.id, 1, {
        title: 'New Heading',
        text: v2Text,
      });
      const newMdPath = path.join(archive, 'manuscripts', manuscript.id, ch1Renamed.chapter.file);
      assert.equal(ch1Renamed.chapter.file, '01-new-heading.md');
      assert.equal(await fileExists(newMdPath), true);
      assert.equal(await fs.readFile(newMdPath, 'utf8'), v2Text);
      assert.equal(await fileExists(oldMdPath), false, 'Old chapter file should be moved out of manuscript dir');

      const trashAfterRename = await fs.readdir(trashDir);
      const trashedChapter = trashAfterRename.find((f) => f.endsWith('01-old-heading.md'));
      assert.ok(trashedChapter, `Expected trashed chapter in .trash, got: ${trashAfterRename.join(', ')}`);
      assert.equal(await fs.readFile(path.join(trashDir, trashedChapter), 'utf8'), v1Text);

      // 8c. Direct moveToTrash rejects path traversal and returns null for ENOENT
      await assert.rejects(
        () => moveToTrash(archive, path.join(tmpRoot, 'outside.txt')),
        (err) => err && err.statusCode === 403
      );
      assert.equal(await moveToTrash(archive, path.join(archive, 'does-not-exist.md')), null);

      // 8d. loadArchive ignores .trash cleanly
      const loaded = await loadArchive(archive);
      assert.equal(loaded.annotations.length, 0);
      assert.equal(loaded.manuscripts.length, 1);
      assert.equal(loaded.manuscripts[0].chapters.length, 1);
      assert.equal(loaded.manuscripts[0].chapters[0].title, 'New Heading');
    });

    // 9. Title rename into an already-existing destination file never silently destroys it
    await check('title change colliding with existing destination file conflicts with baseRevision and backs up without it', async () => {
      const archive = path.join(tmpRoot, 'rename-collision');
      await ensureArchiveLayout(archive);

      const { manuscript } = await createManuscript(archive, { title: 'Book', kind: 'novel' });
      const msDir = path.join(archive, 'manuscripts', manuscript.id);
      const initial = await saveManuscriptChapter(archive, manuscript.id, 1, {
        title: 'Door',
        text: 'original words',
      });
      const rev = initial.revision;

      // Plant an externally synced destination file (e.g. from OneDrive/iCloud).
      const gatePath = path.join(msDir, '01-gate.md');
      const doorPath = path.join(msDir, '01-door.md');
      await fs.writeFile(gatePath, 'WORDS FROM THE LAPTOP', 'utf8');

      // 9a. With baseRevision: must reject with 409 and preserve both files untouched.
      await assert.rejects(
        () =>
          saveManuscriptChapter(archive, manuscript.id, 1, {
            title: 'Gate',
            text: 'desktop words',
            baseRevision: rev,
          }),
        (err) =>
          err &&
          err.statusCode === 409 &&
          err.conflict === true &&
          err.currentText === 'WORDS FROM THE LAPTOP' &&
          err.currentRevision === contentRevision('WORDS FROM THE LAPTOP')
      );
      assert.equal(await fs.readFile(gatePath, 'utf8'), 'WORDS FROM THE LAPTOP');
      assert.equal(await fs.readFile(doorPath, 'utf8'), 'original words');

      // 9b. Without baseRevision: preserves both overwritten destination and old source in .trash/.
      await saveManuscriptChapter(archive, manuscript.id, 1, {
        title: 'Gate',
        text: 'desktop words',
      });
      assert.equal(await fs.readFile(gatePath, 'utf8'), 'desktop words');
      assert.equal(await fileExists(doorPath), false);

      const trashDir = path.join(archive, '.trash');
      const trashNames = await fs.readdir(trashDir);
      const trashContents = await Promise.all(
        trashNames.map((f) => fs.readFile(path.join(trashDir, f), 'utf8'))
      );
      assert.ok(trashContents.includes('WORDS FROM THE LAPTOP'), 'Expected destination file backup in .trash');
      assert.ok(trashContents.includes('original words'), 'Expected source file backup in .trash');
    });

    // 10. Multi-step fault rollback: failed manuscript.json or locked rename rolls back cleanly
    await check('ENOSPC on manuscript.json and EBUSY on rename roll back cleanly without self-conflict on retry', async () => {
      const archive = path.join(tmpRoot, 'rollback-check');
      await ensureArchiveLayout(archive);

      const { manuscript } = await createManuscript(archive, { title: 'Book', kind: 'novel' });
      const msDir = path.join(archive, 'manuscripts', manuscript.id);
      const initial = await saveManuscriptChapter(archive, manuscript.id, 1, {
        title: 'Door',
        text: 'original words',
      });
      const rev = initial.revision;
      const doorPath = path.join(msDir, '01-door.md');
      const gatePath = path.join(msDir, '01-gate.md');

      // 10a. Same-file save where rename onto manuscript.json throws ENOSPC
      setAtomicFsHooks({
        rename: async (src, dst) => {
          if (path.basename(dst) === 'manuscript.json') {
            throw makeFsErr('ENOSPC', 'disk full');
          }
          return fs.rename(src, dst);
        },
      });
      await assert.rejects(
        () =>
          saveManuscriptChapter(archive, manuscript.id, 1, {
            text: 'new words',
            baseRevision: rev,
          }),
        (err) => err && err.statusCode === 507
      );
      resetAtomicFsHooks();
      assert.equal(await fs.readFile(doorPath, 'utf8'), 'original words', 'Failed save must roll back chapter text');

      // Retrying with the original baseRevision must succeed (no self-conflict)
      const retry1 = await saveManuscriptChapter(archive, manuscript.id, 1, {
        text: 'new words',
        baseRevision: rev,
      });
      const rev2 = retry1.revision;
      assert.equal(await fs.readFile(doorPath, 'utf8'), 'new words');

      // 10b. Title rename where rename onto manuscript.json throws ENOSPC
      setAtomicFsHooks({
        rename: async (src, dst) => {
          if (path.basename(dst) === 'manuscript.json') {
            throw makeFsErr('ENOSPC', 'disk full');
          }
          return fs.rename(src, dst);
        },
      });
      await assert.rejects(
        () =>
          saveManuscriptChapter(archive, manuscript.id, 1, {
            title: 'Gate',
            text: 'renamed words',
            baseRevision: rev2,
          }),
        (err) => err && err.statusCode === 507
      );
      resetAtomicFsHooks();
      assert.equal(await fileExists(gatePath), false, 'Rolled-back rename must not leave destination file behind');
      assert.equal(await fs.readFile(doorPath, 'utf8'), 'new words');

      // 10c. Title rename where rename of 01-door.md throws EBUSY
      setAtomicFsHooks({
        sleep: async () => {},
        rename: async (src, dst) => {
          if (path.basename(src) === '01-door.md') {
            throw makeFsErr('EBUSY', 'locked');
          }
          return fs.rename(src, dst);
        },
      });
      await assert.rejects(
        () =>
          saveManuscriptChapter(archive, manuscript.id, 1, {
            title: 'Gate',
            text: 'renamed words',
            baseRevision: rev2,
          }),
        (err) => err && err.statusCode === 503
      );
      resetAtomicFsHooks();
      assert.equal(await fileExists(gatePath), false, 'Failed locked rename must not leave 01-gate.md');
      assert.equal(await fs.readFile(doorPath, 'utf8'), 'new words');
      const metaBeforeRetry = JSON.parse(await fs.readFile(path.join(msDir, 'manuscript.json'), 'utf8'));
      assert.equal(metaBeforeRetry.chapters[0].file, '01-door.md');

      // Retry after lock clears succeeds cleanly
      const retryRename = await saveManuscriptChapter(archive, manuscript.id, 1, {
        title: 'Gate',
        text: 'renamed words',
        baseRevision: rev2,
      });
      assert.equal(retryRename.chapter.file, '01-gate.md');
      assert.equal(await fs.readFile(gatePath, 'utf8'), 'renamed words');
      assert.equal(await fileExists(doorPath), false);
    });

    // 11. SIGKILL at every boundary of a title change leaves exactly ONE chapter 1
    await check('SIGKILL during a chapter title rename never leaves duplicate chapters', async () => {
      for (const stage of ['source-write', 'move', 'meta']) {
        const archive = path.join(tmpRoot, `rename-kill-${stage}`);
        await ensureArchiveLayout(archive);
        const { manuscript } = await createManuscript(archive, { title: 'Book', kind: 'novel' });
        await saveManuscriptChapter(archive, manuscript.id, 1, {
          title: 'Door',
          text: 'original words',
        });

        await new Promise((resolve) => {
          const child = spawn(
            process.execPath,
            [__filename, '--rename-kill-worker', archive, manuscript.id, stage],
            { stdio: 'ignore' }
          );
          child.once('close', resolve);
          child.once('error', resolve);
        });

        const loaded = await loadArchive(archive);
        assert.equal(loaded.manuscripts.length, 1);
        assert.equal(
          loaded.manuscripts[0].chapters.length,
          1,
          `Kill at stage=${stage} produced ${loaded.manuscripts[0].chapters.length} chapters instead of 1`
        );
        const ch = loaded.manuscripts[0].chapters[0];
        assert.equal(ch.n, 1);
        if (stage === 'meta') {
          assert.equal(ch.rawText, 'an hour of new writing', 'Kill at meta stage must preserve new text');
        }

        // Follow-up save after restart recovers cleanly with a single chapter file.
        const recovered = await saveManuscriptChapter(archive, manuscript.id, 1, {
          title: 'Gate',
          text: 'post-recovery writing',
        });
        assert.equal(recovered.chapter.file, '01-gate.md');
        const loadedAfter = await loadArchive(archive);
        assert.equal(loadedAfter.manuscripts[0].chapters.length, 1);
        assert.equal(loadedAfter.manuscripts[0].chapters[0].rawText, 'post-recovery writing');
      }
    });

    // 12. External edit arriving during EBUSY rename retries is caught as 409
    await check('external edit landing during rename retries triggers 409 instead of clobbering', async () => {
      const archive = path.join(tmpRoot, 'retry-race');
      await ensureArchiveLayout(archive);
      const { manuscript } = await createManuscript(archive, { title: 'Book', kind: 'novel' });
      const initial = await saveManuscriptChapter(archive, manuscript.id, 1, {
        title: 'Door',
        text: 'original words',
      });
      const rev = initial.revision;
      const doorPath = path.join(archive, 'manuscripts', manuscript.id, '01-door.md');

      let firstRename = true;
      setAtomicFsHooks({
        sleep: async () => {},
        rename: async (src, dst) => {
          if (firstRename && path.basename(dst) === '01-door.md') {
            firstRename = false;
            await fs.writeFile(doorPath, 'SYNCED EDIT', 'utf8');
            throw makeFsErr('EBUSY', 'cloud sync lock');
          }
          return fs.rename(src, dst);
        },
      });

      await assert.rejects(
        () =>
          saveManuscriptChapter(archive, manuscript.id, 1, {
            title: 'Door',
            text: 'mine',
            baseRevision: rev,
          }),
        (err) =>
          err &&
          err.statusCode === 409 &&
          err.conflict === true &&
          err.currentText === 'SYNCED EDIT' &&
          err.currentRevision === contentRevision('SYNCED EDIT')
      );
      resetAtomicFsHooks();
      assert.equal(await fs.readFile(doorPath, 'utf8'), 'SYNCED EDIT');
      assert.equal(await fileExists(path.join(archive, '.trash')), false);
    });

    await check('a mark another program writes down while you save, change, remove or bring back one is kept', async () => {
      const archiveDir = path.join(tmpRoot, 'marks-beside');
      await ensureArchiveLayout(archiveDir);
      await seedMinimalBook(archiveDir);
      const file = path.join(archiveDir, 'notes', 'w-test-book.jsonl');
      const ids = async () => (await fs.readFile(file, 'utf8')).split('\n').filter(Boolean).map((line) => JSON.parse(line).id);
      const beside = [];
      const meanwhile = async (work) => {
        let written = false;
        setAtomicFsHooks({
          sync: async (fh) => {
            if (!written) {
              written = true;
              beside.push(`a-beside-${beside.length}`);
              await fs.appendFile(file, `${JSON.stringify({ id: beside.at(-1), workId: 'w-test-book', textId: 't-test-book-1', kind: 'note', quote: 'elsewhere', note: 'Written in another program.' })}\n`);
            }
            return fh.sync();
          },
        });
        try {
          return await work();
        } finally {
          resetAtomicFsHooks();
          const now = await ids();
          assert.ok(written);
          assert.deepEqual(beside.filter((id) => !now.includes(id)), [], 'a line of the other program is gone');
          assert.equal(new Set(now).size, now.length, 'a mark is there twice');
        }
      };
      const { annotation: mine } = await meanwhile(() => createAnnotation(archiveDir, { textId: 't-test-book-1', quote: 'stone quay', kind: 'note', note: 'One.' }));
      assert.ok((await ids()).includes(mine.id));
      const { annotation: changed } = await meanwhile(() => updateAnnotation(archiveDir, mine.id, { note: 'Two.' }));
      assert.equal(changed.note, 'Two.');
      const { trash } = await meanwhile(() => deleteAnnotation(archiveDir, mine.id));
      assert.ok(!(await ids()).includes(mine.id));
      await meanwhile(() => restoreAnnotation(archiveDir, mine.id, { trash, workId: 'w-test-book' }));
      assert.ok((await ids()).includes(mine.id));

      await fs.writeFile(file, `${JSON.stringify({ ...mine, rev: undefined })}\n`);
      beside.length = 0;
      await meanwhile(() => deleteAnnotation(archiveDir, mine.id)); // the last one: its file would go to the trash
      assert.deepEqual(await ids(), beside);

      const clipping = 'Test Book (Test Author)\n- Your Highlight on Location 1-2 | Added on Monday, 1 December 2025 10:00:00\n\nThe river ran past the stone quay.\n==========\n';
      const { placed } = await meanwhile(() => importHighlightsBuffer(archiveDir, Buffer.from(clipping), 'My Clippings.txt'));
      assert.equal(placed, 1);
    });

    // 13. Case-differing ids serialize in enqueueWrite and non-canonical manuscript ids are rejected
    await check('case-differing queue keys serialize and non-canonical manuscript ids do not lose chapters', async () => {
      const order = [];
      await Promise.all([
        enqueueWrite('Archive::manuscript::ms-book', async () => {
          order.push('a-start');
          await new Promise((r) => setTimeout(r, 25));
          order.push('a-end');
        }),
        enqueueWrite('archive::manuscript::MS-BOOK', async () => {
          order.push('b-start');
          order.push('b-end');
        }),
      ]);
      assert.deepEqual(order, ['a-start', 'a-end', 'b-start', 'b-end']);

      const archive = path.join(tmpRoot, 'case-ids');
      await ensureArchiveLayout(archive);
      const { manuscript } = await createManuscript(archive, { title: 'Book', kind: 'novel' });
      await saveManuscriptChapter(archive, manuscript.id, 1, { title: 'One', text: 'ch 1' });

      const upperId = manuscript.id.toUpperCase();
      const [resLower, resUpper] = await Promise.allSettled([
        saveManuscriptChapter(archive, manuscript.id, 2, { title: 'Two', text: 'ch 2' }),
        saveManuscriptChapter(archive, upperId, 3, { title: 'Three', text: 'ch 3' }),
      ]);
      assert.equal(resLower.status, 'fulfilled', 'Canonical lowercase id must succeed');
      assert.equal(resUpper.status, 'rejected', 'Non-canonical uppercase id must be rejected');
      assert.equal(resUpper.reason?.statusCode, 404);

      const meta = JSON.parse(
        await fs.readFile(path.join(archive, 'manuscripts', manuscript.id, 'manuscript.json'), 'utf8')
      );
      assert.deepEqual(
        meta.chapters.map((c) => c.n),
        [1, 2]
      );
    });

    // 14. macOS case-only filename (01-Door.md -> 01-door.md) is never trashed
    await check('macOS case-only filename match keeps the saved chapter in place instead of trashing it', async () => {
      const archive = path.join(tmpRoot, 'macos-case');
      await ensureArchiveLayout(archive);
      const { manuscript } = await createManuscript(archive, { title: 'Book', kind: 'novel' });
      const msDir = path.join(archive, 'manuscripts', manuscript.id);
      const initial = await saveManuscriptChapter(archive, manuscript.id, 1, {
        title: 'Door',
        text: 'original words',
      });

      // Rename file and meta.file to mixed case 01-Door.md
      const lowerPath = path.join(msDir, '01-door.md');
      const mixedPath = path.join(msDir, '01-Door.md');
      const tempHop = path.join(msDir, '01-door-hop.md');
      await fs.rename(lowerPath, tempHop);
      await fs.rename(tempHop, mixedPath);
      const metaPath = path.join(msDir, 'manuscript.json');
      const meta = JSON.parse(await fs.readFile(metaPath, 'utf8'));
      meta.chapters[0].file = '01-Door.md';
      await atomicWriteJson(metaPath, meta);

      const origPlatformDesc = Object.getOwnPropertyDescriptor(process, 'platform');
      Object.defineProperty(process, 'platform', { value: 'darwin', configurable: true });
      try {
        await saveManuscriptChapter(archive, manuscript.id, 1, {
          text: 'latest words',
          baseRevision: initial.revision,
        });
      } finally {
        if (origPlatformDesc) {
          Object.defineProperty(process, 'platform', origPlatformDesc);
        }
      }

      assert.equal(await fileExists(mixedPath), true, '01-Door.md must remain in manuscript folder');
      assert.equal(await fs.readFile(mixedPath, 'utf8'), 'latest words');
      assert.equal(await fileExists(path.join(archive, '.trash')), false, 'Newly saved chapter must not be trashed');
    });

    // 15. Unfinished saves are never deleted: only an old, empty or identical one goes to the trash
    await check('cleanupStaleTempFiles deletes nothing and keeps every unfinished save that differs', async () => {
      const dir = path.join(tmpRoot, 'tmp-cleanup');
      const sub = path.join(dir, 'nested');
      await fs.mkdir(sub, { recursive: true });
      await fs.writeFile(path.join(sub, 'chapter.md'), 'the saved words', 'utf8');

      const dayAndMore = new Date(Date.now() - 25 * 60 * 60 * 1000);
      const make = async (name, text, old = true) => {
        const file = path.join(sub, name);
        await fs.writeFile(file, text, 'utf8');
        if (old) await fs.utimes(file, dayAndMore, dayAndMore);
        return file;
      };
      const same = await make('.chapter.md.99999999.deadbeef0001.tmp', 'the saved words');
      const empty = await make('.other.md.99999999.deadbeef0002.tmp', '');
      const differs = await make('.chapter.md.99999999.deadbeef0003.tmp', 'words found nowhere else');
      const alone = await make('.lost.md.99999999.deadbeef0004.tmp', 'the only copy');
      const young = await make('.chapter.md.99999999.deadbeef0005.tmp', 'the saved words', false);
      const running = await make(`.chapter.md.${process.pid}.deadbeef0006.tmp`, 'the saved words');
      const yours = await make('draft.tmp', '');

      const { moved } = await cleanupStaleTempFiles(dir);
      assert.deepEqual(moved.sort(), [same, empty].sort());
      for (const file of [differs, alone, young, running, yours, path.join(sub, 'chapter.md')]) {
        assert.equal(await fileExists(file), true, `${path.basename(file)} must stay`);
      }
      const trash = await fs.readdir(path.join(dir, '.trash'));
      assert.equal(trash.length, 2, 'what was put away is in the trash');
    });

    // 16. Locked old-version or corrupt index.db held open by another process must never block startup
    await check('server starts and serves all books when another process holds an old-version or corrupt index.db open', async () => {
      const spawnHolder = (filePath, mode) =>
        new Promise((resolve, reject) => {
          const code = mode === 'sqlite'
            ? `import { DatabaseSync } from 'node:sqlite';
               const db = new DatabaseSync(process.argv[1]);
               db.prepare('SELECT 1').get();
               process.stdout.write('LOCKED\\n');
               process.stdin.resume();
               process.stdin.on('end', () => { try { db.close(); } catch {} process.exit(0); });`
            : `import fs from 'node:fs';
               const fd = fs.openSync(process.argv[1], 'r+');
               process.stdout.write('LOCKED\\n');
               process.stdin.resume();
               process.stdin.on('end', () => { try { fs.closeSync(fd); } catch {} process.exit(0); });`;
          const child = spawn(process.execPath, ['--input-type=module', '-e', code, filePath], {
            stdio: ['pipe', 'pipe', 'pipe'],
          });
          let out = '';
          let errOut = '';
          const timer = setTimeout(() => {
            try { child.kill(); } catch {}
            reject(new Error(`Holder did not lock file in time: ${errOut}`));
          }, 10000);
          child.stdout.on('data', (d) => {
            out += d.toString();
            if (out.includes('LOCKED')) {
              clearTimeout(timer);
              resolve({
                close: () =>
                  new Promise((done) => {
                    child.once('exit', () => done());
                    try { child.stdin.end(); } catch {}
                    setTimeout(() => { try { child.kill(); } catch {} done(); }, 3000);
                  }),
              });
            }
          });
          child.stderr.on('data', (d) => { errOut += d.toString(); });
          child.once('error', (err) => { clearTimeout(timer); reject(err); });
          child.once('exit', (c) => {
            if (!out.includes('LOCKED')) {
              clearTimeout(timer);
              reject(new Error(`Holder exited early (${c}): ${errOut}`));
            }
          });
        });

      const makeFiveBooks = async (dir) => {
        for (let w = 1; w <= 5; w++) {
          const wid = `w-lk-${w}`;
          const tdir = path.join(dir, 'books', wid, 'text');
          await fs.mkdir(tdir, { recursive: true });
          await fs.writeFile(
            path.join(dir, 'books', wid, 'meta.json'),
            JSON.stringify({ id: wid, title: `Locked Test Book ${w}`, short: `Book ${w}`, author: 'Test Author', year: 1920 + w })
          );
          await fs.writeFile(
            path.join(tdir, '001.json'),
            JSON.stringify({
              id: `t-lk-${w}-1`,
              n: 1,
              title: `Chapter 1 of ${w}`,
              blocks: [{ id: `t-lk-${w}-1:1`, n: 1, type: 'p', text: `Readable opening text of locked test book ${w}.` }],
            })
          );
        }
      };

      // 16a. Another process holds an old-version index.db open
      const oldDir = path.join(tmpRoot, 'locked-old-ver');
      await makeFiveBooks(oldDir);
      await fs.mkdir(path.join(oldDir, '.alexandria'), { recursive: true });
      const oldDbPath = path.join(oldDir, '.alexandria', 'index.db');
      const oldDb = new DatabaseSync(oldDbPath);
      oldDb.exec("CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT); INSERT INTO meta VALUES ('schema_version', '1');");
      oldDb.close();

      let holder = null;
      let srv = null;
      try {
        holder = await spawnHolder(oldDbPath, 'sqlite');
        srv = await startServer({ archiveDir: oldDir, port: 0, host: '127.0.0.1' });
        const base = `http://127.0.0.1:${srv.port}`;
        const auth = { 'X-Alexandria-Token': srv.token };

        const corpus = await (await fetch(`${base}/api/corpus.json`, { headers: auth })).json();
        assert.equal(corpus.works.length, 5, `Expected all 5 books with locked old index.db, got ${corpus.works.length}`);
        const ch = await (await fetch(`${base}/api/texts/t-lk-3-1`, { headers: auth })).json();
        assert.equal(ch.id, 't-lk-3-1');
        assert.ok(ch.blocks && ch.blocks.length === 1);

        await srv.close();
        srv = null;
        await holder.close();
        holder = null;

        // Next start after holder releases old index.db promotes/rebuilds cleanly and removes stale sibling files
        srv = await startServer({ archiveDir: oldDir, port: 0, host: '127.0.0.1' });
        const corpus2 = await (await fetch(`http://127.0.0.1:${srv.port}/api/corpus.json`, {
          headers: { 'X-Alexandria-Token': srv.token },
        })).json();
        assert.equal(corpus2.works.length, 5, 'Expected all 5 books after holder exited');
        await srv.close();
        srv = null;
        const leftFiles = await fs.readdir(path.join(oldDir, '.alexandria'));
        const staleSiblings = leftFiles.filter((f) => /^index-v\d+.*\.db$/.test(f));
        assert.deepEqual(staleSiblings, [], `Expected stale sibling index files cleaned up, got ${staleSiblings.join(', ')}`);
      } finally {
        if (srv) await srv.close().catch(() => {});
        if (holder) await holder.close().catch(() => {});
      }

      // 16b. Another process holds a corrupt index.db open
      const corruptDir = path.join(tmpRoot, 'locked-corrupt');
      await makeFiveBooks(corruptDir);
      await fs.mkdir(path.join(corruptDir, '.alexandria'), { recursive: true });
      const corruptDbPath = path.join(corruptDir, '.alexandria', 'index.db');
      await fs.writeFile(corruptDbPath, 'this is not a valid sqlite database at all!'.repeat(20), 'utf8');

      try {
        holder = await spawnHolder(corruptDbPath, 'fd');
        srv = await startServer({ archiveDir: corruptDir, port: 0, host: '127.0.0.1' });
        const base = `http://127.0.0.1:${srv.port}`;
        const auth = { 'X-Alexandria-Token': srv.token };
        const corpus = await (await fetch(`${base}/api/corpus.json`, { headers: auth })).json();
        assert.equal(corpus.works.length, 5, `Expected all 5 books with locked corrupt index.db, got ${corpus.works.length}`);
        await srv.close();
        srv = null;
      } finally {
        if (srv) await srv.close().catch(() => {});
        if (holder) await holder.close().catch(() => {});
      }
    });
  } finally {
    resetAtomicFsHooks();
    try {
      await fs.rm(tmpRoot, { recursive: true, force: true });
    } catch {}
  }

  console.log(`failed: ${failed}`);
  process.exitCode = failed === 0 ? 0 : 1;
}
