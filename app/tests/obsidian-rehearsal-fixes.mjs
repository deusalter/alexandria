import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { dryRunObsidianVault, importObsidianVault } from '../server/notes/obsidian.mjs';
import { closeNoteIndex } from '../server/notes/index-db.mjs';
import { listNotes, trashPath } from '../server/notes/store.mjs';
import { captureArchiveSnapshot } from '../server/history/engine.mjs';
import { restoreArchiveToDaySafe } from '../server/history/restore.mjs';
import { readPrivacyDoc, isNoteAllowedForAgents } from '../server/notes/privacy.mjs';

const TWO_GIB_PLUS = 2_150_000_000;
const OVER_TEXT_CAP = 130 * 1024 * 1024;
const OVER_STREAM_CAP = 20 * 1024 * 1024;

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`  ok  ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`  FAIL ${name}:`, err && err.stack ? err.stack : err);
  }
}

async function writeFileEnsured(absPath, content) {
  await fsp.mkdir(path.dirname(absPath), { recursive: true });
  await fsp.writeFile(absPath, content);
}

async function createSparseFile(absPath, sizeBytes) {
  await fsp.mkdir(path.dirname(absPath), { recursive: true });
  await fsp.writeFile(absPath, '');
  if (process.platform === 'win32') {
    execFileSync('fsutil', ['sparse', 'setflag', absPath], { stdio: 'ignore' });
  }
  await fsp.truncate(absPath, sizeBytes);
}

async function makeTempPair(prefix) {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), `alex-${prefix}-`));
  const vault = path.join(root, 'vault');
  const archive = path.join(root, 'archive');
  await fsp.mkdir(vault, { recursive: true });
  await fsp.mkdir(archive, { recursive: true });
  return { root, vault, archive };
}

async function cleanupPair(root, archive) {
  try { closeNoteIndex(archive); } catch {}
  await fsp.rm(root, { recursive: true, force: true }).catch(() => {});
}

async function holdFilesUnreadable(paths) {
  if (process.platform === 'win32') {
    const script = [
      '$paths = $env:LOCK_PATHS -split "`n" | Where-Object { $_ }',
      '$streams = @()',
      'foreach ($p in $paths) { $streams += [System.IO.File]::Open($p, [System.IO.FileMode]::Open, [System.IO.FileAccess]::ReadWrite, [System.IO.FileShare]::None) }',
      '[Console]::Out.WriteLine("LOCKED")',
      '[Console]::Out.Flush()',
      '[Console]::In.ReadLine() | Out-Null',
      'foreach ($s in $streams) { $s.Dispose() }',
    ].join('; ');
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
      env: { ...process.env, LOCK_PATHS: paths.join('\n') },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    await new Promise((resolve, reject) => {
      let buf = '';
      child.stdout.on('data', (chunk) => {
        buf += chunk.toString('utf8');
        if (buf.includes('LOCKED')) resolve();
      });
      child.on('error', reject);
      child.on('exit', (code) => {
        if (!buf.includes('LOCKED')) reject(new Error(`Lock helper exited early (${code})`));
      });
    });
    return {
      effective: true,
      release: async () => {
        try { child.stdin.write('done\n'); child.stdin.end(); } catch {}
        await new Promise((resolve) => {
          const t = setTimeout(() => { try { child.kill(); } catch {} resolve(); }, 3000);
          child.once('exit', () => { clearTimeout(t); resolve(); });
        });
      },
    };
  }

  for (const p of paths) await fsp.chmod(p, 0o000);
  let effective = false;
  try {
    fs.readFileSync(paths[0]);
  } catch {
    effective = true;
  }
  return {
    effective,
    release: async () => {
      for (const p of paths) await fsp.chmod(p, 0o644).catch(() => {});
    },
  };
}

console.log('Obsidian rehearsal fixes suite');

await test('locked vault file and locked archive destination file are skipped cleanly without leaking paths', async () => {
  const { root, vault, archive } = await makeTempPair('obs-locked');
  let locker = null;
  try {
    const lockedVaultAbs = path.join(vault, 'Locked', 'Held.md');
    const lockedDestAbs = path.join(archive, 'memory', 'notes', 'Shared', 'LockedDest.md');
    await writeFileEnsured(path.join(vault, 'Notes', 'Good.md'), '# Good\n\nPlain text.\n');
    await writeFileEnsured(lockedVaultAbs, '# Locked in vault\n');
    await writeFileEnsured(path.join(vault, 'Shared', 'LockedDest.md'), '# Updated in vault\n');
    await writeFileEnsured(lockedDestAbs, '# Locked in archive\n');

    locker = await holdFilesUnreadable([lockedVaultAbs, lockedDestAbs]);
    if (!locker.effective) {
      console.log('    (skipping lock assertions when running as root)');
      return;
    }

    const dry = await dryRunObsidianVault(archive, { vaultPath: vault });
    assert.equal(dry.totals.files + dry.totals.skipped, dry.totals.totalDiscovered);
    const skippedMap = new Map(dry.skipped.map((s) => [s.path, s.why]));
    assert.ok(skippedMap.has('Locked/Held.md'), 'Locked vault file must be listed in skipped');
    assert.ok(skippedMap.has('Shared/LockedDest.md'), 'Locked archive destination must be listed in skipped');
    for (const s of dry.skipped) {
      assert.ok(!s.why.includes(root), `Skipped reason must not leak local path: ${s.why}`);
    }

    const rep = await importObsidianVault(archive, { vaultPath: vault });
    assert.equal(rep.copied, 1, 'Unlocked note still imports');
    assert.equal(rep.errors.length, 2, 'Both locked files report clean per-file errors');
    for (const e of rep.errors) {
      assert.ok(!e.error.includes(root), `Import error must not leak local path: ${e.error}`);
    }
    const goodOut = await fsp.readFile(path.join(archive, 'memory', 'notes', 'Notes', 'Good.md'), 'utf8');
    assert.equal(goodOut, '# Good\n\nPlain text.\n');
  } finally {
    if (locker) await locker.release();
    await cleanupPair(root, archive);
  }
});

await test('files over 2 GiB stream into notes and sources and over-cap text files fail cleanly without crashing', async () => {
  const { root, vault, archive } = await makeTempPair('obs-huge');
  try {
    await writeFileEnsured(path.join(vault, 'Notes', 'Normal.md'), '# Normal\n\nWorks.\n');
    await createSparseFile(path.join(vault, 'Attachments', 'HugeNote.md'), TWO_GIB_PLUS);
    await createSparseFile(path.join(vault, 'Sources', 'HugePaper.pdf'), TWO_GIB_PLUS);
    await writeFileEnsured(path.join(vault, 'Daily', '2024-05-13.md'), '# Monday\n\nShort day.\n');
    await createSparseFile(path.join(vault, 'Daily', '2024-05-14.md'), OVER_TEXT_CAP);
    await writeFileEnsured(path.join(vault, 'Manuscripts', 'Novel', '01 - First.md'), '# First\n\nOpening.\n');
    await writeFileEnsured(path.join(vault, 'Manuscripts', 'Novel', '02 - Second.md'), '# Second\n\nMiddle.\n');
    await createSparseFile(path.join(vault, 'Manuscripts', 'Novel', '03 - Huge.md'), OVER_TEXT_CAP);

    const dry = await dryRunObsidianVault(archive, { vaultPath: vault });
    assert.equal(dry.totals.files, 8);
    assert.equal(dry.totals.skipped, 0);

    const snapBefore = await captureArchiveSnapshot(archive, { name: 'before-huge', checkpoint: true });
    const folders = dry.folders.map((f) => ({ path: f.path, action: f.suggest, allowAgents: false }));
    const rep = await importObsidianVault(archive, { vaultPath: vault, folders });
    assert.equal(rep.errors.length, 2, 'Only the two over-cap daybook/manuscript text files should report errors');
    for (const e of rep.errors) {
      assert.ok(e.error.includes('too large'), `Expected plain-English size error, got: ${e.error}`);
      assert.ok(!e.error.includes(root), `Error must not leak path: ${e.error}`);
    }

    const hugeNoteStat = await fsp.stat(path.join(archive, 'memory', 'notes', 'Attachments', 'HugeNote.md'));
    assert.equal(hugeNoteStat.size, TWO_GIB_PLUS, 'Over-2-GiB markdown file streamed into memory/notes');

    const pdfSource = rep.sources.find((s) => s.path === 'Sources/HugePaper.pdf');
    assert.ok(pdfSource, 'Over-2-GiB PDF source imported');
    const hugePdfStat = await fsp.stat(path.join(archive, 'books', pdfSource.id, 'source.pdf'));
    assert.equal(hugePdfStat.size, TWO_GIB_PLUS, 'Over-2-GiB PDF streamed intact');

    // Note index sync must succeed cleanly with the >2 GiB markdown file present
    const indexed = await listNotes(archive, { sync: true });
    assert.ok(indexed.notes.some((n) => n.path === 'Attachments/HugeNote.md'), 'Huge markdown note listed in index');
    assert.ok(indexed.notes.some((n) => n.path === 'Notes/Normal.md'), 'Normal note listed in index');

    // Exact total accounting
    const accounted =
      rep.copied + rep.updated + rep.unchanged + rep.conflicts.length + rep.skipped.length + rep.excluded + rep.errors.length;
    assert.equal(accounted, rep.totalDiscovered, 'totalDiscovered accounting must remain exact');

    // Full history undo (with pre-restore checkpoint) must handle the >2 GiB markdown file without ERR_FS_FILE_TOO_LARGE
    const undoHuge = await restoreArchiveToDaySafe(archive, snapBefore.id, { keepNewerFiles: false });
    assert.equal(undoHuge.ok, true);
    assert.equal(fs.existsSync(path.join(archive, 'memory', 'notes', 'Attachments', 'HugeNote.md')), false);
  } finally {
    await cleanupPair(root, archive);
  }
});

await test('file-vs-folder collision keeps existing file untouched, preserves vault notes privately, and stays idempotent', async () => {
  const { root, vault, archive } = await makeTempPair('obs-file-folder');
  try {
    const existingFileAbs = path.join(archive, 'memory', 'notes', 'Notebook');
    await writeFileEnsured(existingFileAbs, 'my pre-existing regular file\n');
    await writeFileEnsured(path.join(vault, 'Notebook', 'First.md'), '# First\n\nBody one.\n');
    await writeFileEnsured(path.join(vault, 'Notebook', 'Second.md'), '# Second\n\nBody two.\n');

    const dry = await dryRunObsidianVault(archive, { vaultPath: vault });
    assert.equal(dry.totals.conflict, 2, 'Both files under blocked folder report as conflicts in dry run');

    const rep1 = await importObsidianVault(archive, { vaultPath: vault });
    assert.equal(rep1.errors.length, 0, 'No raw EEXIST/mkdir errors');
    assert.equal(rep1.conflicts.length, 2);
    assert.ok(rep1.conflicts.every((c) => c.reason === 'destination-parent-is-file'));

    // Pre-existing regular file must be byte-for-byte untouched
    assert.equal(await fsp.readFile(existingFileAbs, 'utf8'), 'my pre-existing regular file\n');

    // Both vault notes arrived in the same sibling folder
    const keptPaths = rep1.conflicts.map((c) => c.kept).sort();
    const keptDir0 = path.posix.dirname(keptPaths[0]);
    const keptDir1 = path.posix.dirname(keptPaths[1]);
    assert.equal(keptDir0, keptDir1, 'Both notes share the same sibling folder');
    assert.equal(
      await fsp.readFile(path.join(archive, ...keptPaths[0].split('/')), 'utf8'),
      '# First\n\nBody one.\n'
    );
    assert.equal(
      await fsp.readFile(path.join(archive, ...keptPaths[1].split('/')), 'utf8'),
      '# Second\n\nBody two.\n'
    );

    // Privacy: the sibling folder must be excluded from agents (fail-closed)
    const keptFolderRel = keptDir0.replace(/^memory\/notes\//, '');
    const privDoc = await readPrivacyDoc(archive);
    const refs = new Set((privDoc.items || []).map((e) => e.ref));
    assert.ok(refs.has(`note-folder:${keptFolderRel}`), `Sibling folder "${keptFolderRel}" must be excluded from agents`);
    const allowed = await isNoteAllowedForAgents(archive, keptPaths[0].replace(/^memory\/notes\//, ''));
    assert.equal(allowed, false, 'Imported note inside sibling folder must stay private from agents');

    // Re-import unchanged: must be idempotent (no duplicate conflict copies)
    const rep2 = await importObsidianVault(archive, { vaultPath: vault });
    assert.equal(rep2.unchanged, 2);
    assert.equal(rep2.conflicts.length, 0);
    assert.equal(rep2.errors.length, 0);

    // Edit one note in vault and re-import: must keep both the earlier copy and the new version
    await writeFileEnsured(path.join(vault, 'Notebook', 'First.md'), '# First\n\nEdited in vault.\n');
    const rep3 = await importObsidianVault(archive, { vaultPath: vault });
    assert.equal(rep3.unchanged, 1);
    assert.equal(rep3.conflicts.length, 1);
    assert.equal(rep3.conflicts[0].reason, 'destination-parent-is-file');
    assert.notEqual(rep3.conflicts[0].kept, keptPaths[0], 'New version must not overwrite earlier copy');
    assert.equal(await fsp.readFile(existingFileAbs, 'utf8'), 'my pre-existing regular file\n');
    assert.equal(
      await fsp.readFile(path.join(archive, ...keptPaths[0].split('/')), 'utf8'),
      '# First\n\nBody one.\n'
    );
    assert.equal(
      await fsp.readFile(path.join(archive, ...rep3.conflicts[0].kept.split('/')), 'utf8'),
      '# First\n\nEdited in vault.\n'
    );
  } finally {
    await cleanupPair(root, archive);
  }
});

await test('full history undo prunes Obsidian manifest so move again restores all files while single-note trash still stays deleted', async () => {
  const { root, vault, archive } = await makeTempPair('obs-undo');
  try {
    await writeFileEnsured(path.join(archive, 'memory', 'notes', 'PreExisting.md'), '# Mine\n\nBefore move.\n');
    await writeFileEnsured(path.join(vault, 'Notes', 'Alpha.md'), '# Alpha\n\nFirst note.\n');
    await writeFileEnsured(path.join(vault, 'Notes', 'Beta.md'), '# Beta\n\nSecond note.\n');
    await writeFileEnsured(path.join(vault, 'Daily', '2024-05-13.md'), '# Day\n\nJournal entry.\n');
    await writeFileEnsured(path.join(vault, 'Manuscripts', 'Novel', '01 - Start.md'), '# Start\n\nChapter one.\n');
    await writeFileEnsured(path.join(vault, 'Manuscripts', 'Novel', '02 - Next.md'), '# Next\n\nChapter two.\n');
    await createSparseFile(path.join(vault, 'Attachments', 'BigVideo.bin'), OVER_STREAM_CAP);

    // Snapshot before the move
    const snap = await captureArchiveSnapshot(archive, { name: 'before-move', checkpoint: true });

    // Move 1 using dry-run suggested actions (notes, daybook, manuscript)
    const dry1 = await dryRunObsidianVault(archive, { vaultPath: vault });
    const folders = dry1.folders.map((f) => ({ path: f.path, action: f.suggest, allowAgents: false }));
    const rep1 = await importObsidianVault(archive, { vaultPath: vault, folders });
    assert.equal(rep1.copied, 6);
    assert.equal(rep1.daybookEntries, 1);
    assert.equal(rep1.manuscripts.length, 1);
    assert.equal(rep1.errors.length, 0);

    // Full undo back to pre-move snapshot (must also handle the >2 GiB moved attachment cleanly)
    const undo = await restoreArchiveToDaySafe(archive, snap.id, { keepNewerFiles: false });
    assert.equal(undo.ok, true);
    assert.ok(undo.removedFiles >= 6);
    assert.equal(fs.existsSync(path.join(archive, 'memory', 'notes', 'Notes', 'Alpha.md')), false);
    assert.equal(fs.existsSync(path.join(archive, 'memory', 'notes', 'Attachments', 'BigVideo.bin')), false);

    // Edit one file in vault, leave five unchanged
    await writeFileEnsured(path.join(vault, 'Notes', 'Alpha.md'), '# Alpha\n\nEdited after undo.\n');

    // Dry run after undo must see ALL six files as new (not `same`)
    const dryAfterUndo = await dryRunObsidianVault(archive, { vaultPath: vault });
    assert.equal(dryAfterUndo.totals.new, 6, 'Every undone file must show as new after full undo');
    assert.equal(dryAfterUndo.totals.same, 0);

    // Move 2 must restore ALL six files
    const rep2 = await importObsidianVault(archive, { vaultPath: vault, folders });
    assert.equal(rep2.copied, 6, 'Every undone note, attachment, daily note, and chapter must come back');
    assert.equal(rep2.unchanged, 0);
    assert.equal(rep2.errors.length, 0);
    assert.equal(
      await fsp.readFile(path.join(archive, 'memory', 'notes', 'Notes', 'Alpha.md'), 'utf8'),
      '# Alpha\n\nEdited after undo.\n'
    );
    assert.equal(
      await fsp.readFile(path.join(archive, 'memory', 'notes', 'Notes', 'Beta.md'), 'utf8'),
      '# Beta\n\nSecond note.\n'
    );
    assert.equal(
      (await fsp.stat(path.join(archive, 'memory', 'notes', 'Attachments', 'BigVideo.bin'))).size,
      OVER_STREAM_CAP
    );
    assert.equal(rep2.daybookEntries, 1);
    assert.equal(rep2.manuscripts.length, 1);
    assert.equal(rep2.manuscripts[0].chapters, 2);

    // Single-note trash (NOT history undo) must still keep an unchanged note deleted on re-import
    await trashPath(archive, 'Notes/Beta.md');
    assert.equal(fs.existsSync(path.join(archive, 'memory', 'notes', 'Notes', 'Beta.md')), false);
    const rep3 = await importObsidianVault(archive, { vaultPath: vault, folders });
    assert.equal(rep3.unchanged, 6);
    assert.equal(rep3.copied, 0);
    assert.equal(fs.existsSync(path.join(archive, 'memory', 'notes', 'Notes', 'Beta.md')), false);
  } finally {
    await cleanupPair(root, archive);
  }
});

await test('bringing back a day with default settings or undo does not duplicate daybook entries, chapters, or notes on re-import', async () => {
  const { root, vault, archive } = await makeTempPair('obs-restore-nodup');
  try {
    await writeFileEnsured(path.join(vault, 'Notes', 'A.md'), '# A\n\nOriginal note.\n');
    await writeFileEnsured(path.join(vault, 'Daily', '2024-05-13.md'), '# Day\n\nOriginal day.\n');
    await writeFileEnsured(path.join(vault, 'Manuscripts', 'Novel', '01 - Start.md'), '# Start\n\nChapter one.\n');
    await writeFileEnsured(path.join(vault, 'Manuscripts', 'Novel', '02 - Next.md'), '# Next\n\nChapter two.\n');

    const dry1 = await dryRunObsidianVault(archive, { vaultPath: vault });
    const folders = dry1.folders.map((f) => ({ path: f.path, action: f.suggest, allowAgents: false }));
    const rep1 = await importObsidianVault(archive, { vaultPath: vault, folders });
    assert.equal(rep1.copied, 4);

    // Edit note once before snapshot so it differs from the vault bytes
    const noteAbs = path.join(archive, 'memory', 'notes', 'Notes', 'A.md');
    await writeFileEnsured(noteAbs, '# A\n\nFirst edit in Alexandria.\n');

    // Snapshot after move (and note edit)
    const snapAfterMove = await captureArchiveSnapshot(archive, { name: 'after-move', checkpoint: true });

    // Edit imported daybook entry, chapter 1, and note again
    const yoursDir = path.join(archive, 'memory', 'yours');
    const dayFilesBefore = (await fsp.readdir(yoursDir)).filter((f) => f.endsWith('.md'));
    assert.equal(dayFilesBefore.length, 1);
    const dayAbs = path.join(yoursDir, dayFilesBefore[0]);
    const dayOrig = await fsp.readFile(dayAbs, 'utf8');
    await writeFileEnsured(dayAbs, `${dayOrig}\nAdded line in daybook.\n`);

    const msDir = path.join(archive, 'manuscripts', rep1.manuscripts[0].id);
    const ch1Files = (await fsp.readdir(msDir)).filter((f) => f.startsWith('01-') && f.endsWith('.md'));
    assert.equal(ch1Files.length, 1);
    const ch1Abs = path.join(msDir, ch1Files[0]);
    const ch1Orig = await fsp.readFile(ch1Abs, 'utf8');
    await writeFileEnsured(ch1Abs, `${ch1Orig}\nAdded line in chapter 1.\n`);

    await writeFileEnsured(noteAbs, '# A\n\nSecond edit in Alexandria.\n');

    // Bring back the post-move snapshot with default settings (`keepNewerFiles: true`)
    const restored = await restoreArchiveToDaySafe(archive, snapAfterMove.id);
    assert.equal(restored.ok, true);
    assert.equal(restored.restoredFiles, 3);
    assert.equal(restored.removedFiles, 0);

    // Move the unchanged vault again: must produce ZERO duplicates and ZERO conflicts
    const repAfterRestore = await importObsidianVault(archive, { vaultPath: vault, folders });
    assert.equal(repAfterRestore.copied, 0, 'Must not copy already-imported files again after default restore');
    assert.equal(repAfterRestore.updated, 0);
    assert.equal(repAfterRestore.conflicts.length, 0, 'Must not create conflict copy beside restored note');
    assert.equal(repAfterRestore.unchanged, 4);
    assert.equal((await fsp.readdir(yoursDir)).filter((f) => f.endsWith('.md')).length, 1);
    const msMeta1 = JSON.parse(await fsp.readFile(path.join(msDir, 'manuscript.json'), 'utf8'));
    assert.equal(msMeta1.chapters.length, 2);

    // Now undo that restore (`{ undo: true }`) and move the unchanged vault again: still ZERO duplicates
    const undone = await restoreArchiveToDaySafe(archive, restored.checkpointId, { undo: true });
    assert.equal(undone.ok, true);
    const repAfterUndo = await importObsidianVault(archive, { vaultPath: vault, folders });
    assert.equal(repAfterUndo.copied, 0, 'Must not duplicate files after undoing a restore');
    assert.equal(repAfterUndo.updated, 0);
    assert.equal(repAfterUndo.conflicts.length, 0);
    assert.equal(repAfterUndo.unchanged, 4);
    assert.equal((await fsp.readdir(yoursDir)).filter((f) => f.endsWith('.md')).length, 1);
    const msMeta2 = JSON.parse(await fsp.readFile(path.join(msDir, 'manuscript.json'), 'utf8'));
    assert.equal(msMeta2.chapters.length, 2);
  } finally {
    await cleanupPair(root, archive);
  }
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
