import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import {
  atomicWriteFile,
  atomicWriteJson,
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
  putState,
  saveManuscriptChapter,
} from '../server/writes.mjs';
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

// Inline worker mode so tests/run.mjs does not need to exclude a separate helper file.
const workerFlagIdx = process.argv.indexOf('--crash-worker');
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

      // Also plant explicit partial .tmp files across directories to guarantee loadArchive ignores them.
      await fs.writeFile(path.join(summonsDir, '.s-crash-00.json.99999.deadbeef.tmp'), '{half-written', 'utf8');
      await fs.writeFile(path.join(crashArchive, 'notes', '.w-test.jsonl.99999.deadbeef.tmp'), '{"broken', 'utf8');

      const loaded = await loadArchive(crashArchive);
      assert.equal(loaded.summons.length, concurrency, `Expected ${concurrency} summons loaded, got ${loaded.summons.length}`);
      for (let s = 0; s < concurrency; s++) {
        const id = `s-crash-${String(s).padStart(2, '0')}`;
        assert.ok(loaded.summons.some((item) => item.id === id), `Missing summon ${id} after crash kills`);
      }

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

      // Verify HTTP endpoint returns 409 with plain message and keeps disk intact.
      const srv = await startServer({ archiveDir: archive, port: 0, host: '127.0.0.1' });
      try {
        const res = await fetch(
          `http://127.0.0.1:${srv.port}/api/manuscripts/${encodeURIComponent(manuscript.id)}/chapters/1`,
          {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ title: 'Low Tide', text: 'Stale HTTP save', baseRevision: r1 }),
          }
        );
        assert.equal(res.status, 409);
        const body = await res.json();
        assert.equal(body.error, 'This chapter changed since you opened it.');
        assert.equal(await fs.readFile(chPath, 'utf8'), windowAText);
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
          headers: { 'Content-Type': 'application/json' },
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
          err.message === 'Archive folder cannot be written (permission denied or locked).'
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
          err.message === 'Archive folder cannot be written (permission denied or locked).'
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
      assert.equal(created.annotation.id, 'a-006', 'Should pick next id past externally synced a-005');
      const lines = (await fs.readFile(notesPath, 'utf8'))
        .split('\n')
        .filter((l) => l.trim())
        .map((l) => JSON.parse(l));
      assert.equal(lines.length, 2);
      assert.ok(lines.some((n) => n.id === 'a-005' && n.note === 'Synced from iCloud'));
      assert.ok(lines.some((n) => n.id === 'a-006' && n.note === 'Added locally'));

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
  } finally {
    resetAtomicFsHooks();
    try {
      await fs.rm(tmpRoot, { recursive: true, force: true });
    } catch {}
  }

  console.log(`failed: ${failed}`);
  process.exitCode = failed === 0 ? 0 : 1;
}
