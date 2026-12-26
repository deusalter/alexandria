import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { captureArchiveSnapshot, restorePageVersion } from '../server/history/engine.mjs';
import { trashPath } from '../server/notes/store.mjs';
import { restoreArchiveToDaySafe, recoverInterruptedHistoryRestore } from '../server/history/restore.mjs';
import { closeNoteIndex } from '../server/notes/index-db.mjs';
import { readPrivacyDoc, evaluateAgentAccess } from '../server/notes/privacy.mjs';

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

async function writeRel(root, rel, content) {
  const abs = path.join(root, ...rel.split('/'));
  await fsp.mkdir(path.dirname(abs), { recursive: true });
  await fsp.writeFile(abs, content, 'utf8');
  return abs;
}

async function makeArchive() {
  return fsp.mkdtemp(path.join(os.tmpdir(), 'alex-hist-nfd-'));
}

async function cleanupArchive(dir) {
  try { closeNoteIndex(dir); } catch {}
  await fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
}

console.log('History restore NFD filenames suite');

await test('full undo removes newly added NFD-named files and folders without leaving accents behind', async () => {
  const archive = await makeArchive();
  try {
    await writeRel(archive, 'memory/notes/Before.md', '# Before\n\nOriginal note.\n');
    const snap = await captureArchiveSnapshot(archive, { name: 'before-nfd', checkpoint: true });

    const nfdFile = 'memory/notes/Unicode/Cafe\u0301 NFD.md';
    const nfdDirFile = 'memory/notes/Re\u0301sume\u0301/Na\u0308ive.md';
    const nfdAbs = await writeRel(archive, nfdFile, '# Cafe NFD\n\nAdded after snapshot.\n');
    const nfdDirAbs = await writeRel(archive, nfdDirFile, '# Naive\n\nInside NFD folder.\n');

    const res = await restoreArchiveToDaySafe(archive, snap.id, { keepNewerFiles: false });
    assert.equal(res.ok, true);
    assert.equal(res.removedFiles, 2, `Expected 2 removed files, got ${res.removedFiles}`);
    assert.equal(res.keptNewerFiles, 0, `Expected 0 kept newer files, got ${res.keptNewerFiles}`);
    assert.equal(fs.existsSync(nfdAbs), false, 'NFD file must not be left behind after full undo');
    assert.equal(fs.existsSync(nfdDirAbs), false, 'File inside NFD folder must not be left behind after full undo');
    assert.equal(fs.existsSync(path.join(archive, 'memory', 'notes', 'Before.md')), true);

    // Backup copy must be preserved in .trash/pre-history-restore-.../
    const backupAbs = path.join(archive, ...res.preservedAt.split('/'), ...nfdFile.split('/'));
    assert.equal(await fsp.readFile(backupAbs, 'utf8'), '# Cafe NFD\n\nAdded after snapshot.\n');
  } finally {
    await cleanupArchive(archive);
  }
});

await test('full undo removes a newer NFD sibling beside a pre-existing NFC file on NFC/NFD-distinct filesystems', async () => {
  const archive = await makeArchive();
  try {
    const nfcRel = 'memory/notes/Unicode/Caf\u00e9.md';
    const nfdRel = 'memory/notes/Unicode/Cafe\u0301.md';
    const nfcAbs = await writeRel(archive, nfcRel, '# NFC version\n');
    const snap = await captureArchiveSnapshot(archive, { name: 'with-nfc', checkpoint: true });

    await writeRel(archive, nfdRel, '# NFD sibling\n');
    const entriesAfterAdd = await fsp.readdir(path.join(archive, 'memory', 'notes', 'Unicode'));
    if (entriesAfterAdd.length < 2) {
      // Filesystem (e.g. macOS APFS) folds NFC and NFD into the same inode; verify restore reverts content.
      const res = await restoreArchiveToDaySafe(archive, snap.id, { keepNewerFiles: false });
      assert.equal(res.ok, true);
      assert.equal(await fsp.readFile(nfcAbs, 'utf8'), '# NFC version\n');
      return;
    }

    const res = await restoreArchiveToDaySafe(archive, snap.id, { keepNewerFiles: false });
    assert.equal(res.ok, true);
    assert.equal(res.removedFiles, 1, 'Newer NFD sibling must be removed');
    const remaining = await fsp.readdir(path.join(archive, 'memory', 'notes', 'Unicode'));
    assert.deepEqual(remaining, ['Caf\u00e9.md'], 'Only pre-existing NFC file should remain');
    assert.equal(await fsp.readFile(nfcAbs, 'utf8'), '# NFC version\n');
  } finally {
    await cleanupArchive(archive);
  }
});

await test('restoring an edited pre-existing NFD file updates it in place without creating a duplicate NFC copy', async () => {
  const archive = await makeArchive();
  try {
    const nfdRel = 'memory/notes/Unicode/E\u0301tude.md';
    const nfdAbs = await writeRel(archive, nfdRel, '# Etude v1\n\nOriginal.\n');
    const snap = await captureArchiveSnapshot(archive, { name: 'etude-v1', checkpoint: true });

    await writeRel(archive, nfdRel, '# Etude v2\n\nEdited.\n');

    const res = await restoreArchiveToDaySafe(archive, snap.id);
    assert.equal(res.ok, true);
    assert.equal(res.restoredFiles, 1);
    const entries = await fsp.readdir(path.join(archive, 'memory', 'notes', 'Unicode'));
    assert.equal(entries.length, 1, `Expected 1 file, got: ${JSON.stringify(entries)}`);
    assert.equal(await fsp.readFile(nfdAbs, 'utf8'), '# Etude v1\n\nOriginal.\n');
  } finally {
    await cleanupArchive(archive);
  }
});

await test('a note that comes back has the rule it had, however its accents are written; the others keep theirs', async () => {
  const archive = await makeArchive();
  try {
    const names = ['Cafe\u0301.md', 'Re\u0301sume\u0301/Inside.md', 'O\u0308ffentlich.md'];
    for (const n of names) await writeRel(archive, `memory/notes/${n}`, `Only in ${n.length}.\n`);
    await writeRel(archive, 'privacy/exclusions.json', JSON.stringify({ items: [{ ref: `note:${names[0]}` }, { ref: 'note-folder:Re\u0301sume\u0301' }], allow: [] }));
    const snap = await captureArchiveSnapshot(archive, { name: 'before', checkpoint: true });
    for (const n of names) await fsp.rm(path.join(archive, 'memory', 'notes', ...n.split('/')));
    await fsp.rm(path.join(archive, 'memory', 'notes', 'Re\u0301sume\u0301'), { recursive: true });
    await restoreArchiveToDaySafe(archive, snap.id, {});
    const doc = await readPrivacyDoc(archive), here = (dir) => fs.readdirSync(path.join(archive, 'memory', 'notes', dir), { withFileTypes: true }).flatMap((x) => (x.isDirectory() ? here(path.posix.join(dir, x.name)) : [path.posix.join(dir, x.name)]));
    assert.deepEqual(here('').map((n) => [n.normalize('NFC'), evaluateAgentAccess(doc, n).allowed]).sort(), [['Caf\u00e9.md', false], ['R\u00e9sum\u00e9/Inside.md', false], ['\u00d6ffentlich.md', true]]);
  } finally {
    await cleanupArchive(archive);
  }
});

await test('so has one that is brought back by itself, whoever took it away', async () => {
  for (const byApp of [true, false]) {
    const archive = await makeArchive();
    try {
      const name = 'Cafe\u0301.md', abs = await writeRel(archive, `memory/notes/${name}`, 'Only here.\n');
      await writeRel(archive, 'privacy/exclusions.json', JSON.stringify({ items: [{ ref: `note:${name}` }], allow: [] }));
      const snap = await captureArchiveSnapshot(archive, { name: 'before', checkpoint: true });
      if (byApp) await trashPath(archive, name); else await fsp.rm(abs);
      await restorePageVersion(archive, { relPath: `memory/notes/${name}`.normalize('NFC'), versionId: `snap:${snap.id}` });
      const [back] = fs.readdirSync(path.join(archive, 'memory', 'notes'));
      assert.equal(evaluateAgentAccess(await readPrivacyDoc(archive), back).allowed, false, `${byApp ? 'the app' : 'another program'}: ${back}`);
    } finally {
      await cleanupArchive(archive);
    }
  }
});

await test('restoring a previously open NFD note that held now-private lines keeps the actual NFD file closed to agents', async () => {
  const archive = await makeArchive();
  try {
    const notesDir = path.join(archive, 'memory', 'notes');
    const nfdRel = 'memory/notes/Re\u0301sume\u0301.md';
    const secret = 'the hidden line about my secret plan\n';
    const openAbs = await writeRel(archive, nfdRel, '# Open\n\n' + secret);
    const snap = await captureArchiveSnapshot(archive, { name: 'before-private-move', checkpoint: true });

    await writeRel(archive, nfdRel, '# Open\n\nnothing here\n');
    await writeRel(archive, 'memory/notes/Private.md', secret);
    await writeRel(
      archive,
      'privacy/exclusions.json',
      JSON.stringify({ items: [{ ref: 'note:Private.md' }], allow: [] })
    );

    const res = await restoreArchiveToDaySafe(archive, snap.id);
    assert.equal(res.ok, true);
    assert.equal(res.madePrivate.length, 1);

    const doc = await readPrivacyDoc(archive);
    const entries = await fsp.readdir(notesDir);
    const resumeEntry = entries.find((n) => n.normalize('NFC') === 'R\u00e9sum\u00e9.md');
    assert.ok(resumeEntry, 'Restored NFD note must exist');
    const content = await fsp.readFile(path.join(notesDir, resumeEntry), 'utf8');
    assert.ok(content.includes('hidden line'), 'Restored note holds the secret line');
    assert.equal(
      evaluateAgentAccess(doc, resumeEntry).allowed,
      false,
      'Privacy rule must match the actual on-disk NFD filename returned by readdir'
    );
    assert.equal(
      evaluateAgentAccess(doc, resumeEntry).allowed,
      false,
      'Agents must not be allowed to read the restored NFD file'
    );
    assert.equal(
      entries.filter((n) => n.normalize('NFC') === 'R\u00e9sum\u00e9.md').length,
      1,
      'Must not create a duplicate NFC copy beside the NFD file'
    );

    // Also verify a private note with an NFD name is read when deciding what to keep private
    const archive2 = await makeArchive();
    try {
      const secret2 = 'another private sentence that moved into an nfd note\n';
      await writeRel(archive2, 'memory/notes/Open.md', '# Open\n\nline one\nline two\nline three\n' + secret2);
      const snap2 = await captureArchiveSnapshot(archive2, { name: 'nfd-priv', checkpoint: true });
      await writeRel(archive2, 'memory/notes/Open.md', '# Open\n\nline one\nline two\nline three\n');
      await writeRel(archive2, 'memory/notes/Prive\u0301.md', secret2);
      await writeRel(
        archive2,
        'privacy/exclusions.json',
        JSON.stringify({ items: [{ ref: 'note:Prive\u0301.md' }], allow: [] })
      );
      const res2 = await restoreArchiveToDaySafe(archive2, snap2.id);
      assert.equal(res2.ok, true);
      const doc2 = await readPrivacyDoc(archive2);
      assert.equal(evaluateAgentAccess(doc2, 'Open.md').allowed, false, 'Open.md must be made private when line is in NFD private note');
    } finally {
      await cleanupArchive(archive2);
    }
  } finally {
    await cleanupArchive(archive);
  }
});

await test('interrupted mid-swap restore rolls back an actually-overwritten NFD-named file cleanly', async () => {
  const archive = await makeArchive();
  try {
    // Alphabetically first so mid-swap (first half of restorePlan) actually overwrites the NFD file before crashing
    const nfdRel = 'memory/notes/A_Cafe\u0301 Rollback.md';
    const nfdAbs = await writeRel(archive, nfdRel, '# Before edit\n');
    await writeRel(archive, 'memory/notes/Z_Other.md', '# Other v1\n');
    const snap = await captureArchiveSnapshot(archive, { name: 'before-crash', checkpoint: true });

    await writeRel(archive, nfdRel, '# After edit\n');
    await writeRel(archive, 'memory/notes/Z_Other.md', '# Other v2\n');

    await assert.rejects(
      () => restoreArchiveToDaySafe(archive, snap.id, { _faultAfter: 'mid-swap' }),
      (err) => err && err.code === 'SIMULATED_CRASH'
    );

    // Confirm the NFD file really was overwritten before the simulated crash
    assert.equal(await fsp.readFile(nfdAbs, 'utf8'), '# Before edit\n');

    const rec = await recoverInterruptedHistoryRestore(archive);
    assert.equal(rec.ok, true);
    assert.equal(rec.endedIn, 'old');
    assert.equal(await fsp.readFile(nfdAbs, 'utf8'), '# After edit\n');
    assert.equal(await fsp.readFile(path.join(archive, 'memory', 'notes', 'Z_Other.md'), 'utf8'), '# Other v2\n');
    const noteEntries = await fsp.readdir(path.join(archive, 'memory', 'notes'));
    assert.equal(noteEntries.filter((n) => n.normalize('NFC') === 'A_Caf\u00e9 Rollback.md').length, 1);
  } finally {
    await cleanupArchive(archive);
  }
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
