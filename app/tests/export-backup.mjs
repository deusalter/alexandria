import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import AdmZip from 'adm-zip';
import {
  BACKUP_FILENAME_RE,
  MAX_BACKUP_ENTRIES,
  MAX_BACKUP_UNCOMPRESSED_BYTES,
  createArchiveBackup,
  inspectBackup,
  restoreArchiveBackup,
  recoverInterruptedRestore,
  getBackupSettings,
  updateBackupSettings,
  listBackups,
  thinBackups,
  runScheduledBackupIfDue,
  startBackupScheduler,
  whyNotWritten,
} from '../server/export/backup.mjs';
import { loadArchive } from '../server/archive.mjs';
import { closeEventStreams, subscribeArchiveEvents } from '../server/events.mjs';
import { ensureBackupScheduler, stopBackupScheduler } from '../server/routes/export.mjs';
import { putState, getState } from '../server/writes.mjs';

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

async function writeFileEnsuringDir(filePath, content) {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, content);
}

async function listAllFilesRel(rootDir, prefix = '') {
  const out = [];
  let entries;
  try {
    entries = await fs.readdir(rootDir, { withFileTypes: true });
  } catch (err) {
    if (err && err.code === 'ENOENT') return [];
    throw err;
  }
  entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const e of entries) {
    const rel = prefix ? `${prefix}/${e.name}` : e.name;
    const full = path.join(rootDir, e.name);
    if (e.isDirectory()) {
      out.push(...(await listAllFilesRel(full, rel)));
    } else if (e.isFile()) {
      out.push(rel);
    }
  }
  return out;
}

/**
 * Low-level raw ZIP builder for crafting hostile/malformed/ZIP64 test archives
 * without any automatic path sanitization.
 */
function buildRawZip(
  entries,
  { overrideEntryCount = null, overrideUncompressedSize = null, zip64Entries = null } = {}
) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.isBuffer(entry.name) ? entry.name : Buffer.from(entry.name, 'utf8');
    const uncompressed = Buffer.isBuffer(entry.data)
      ? entry.data
      : Buffer.from(String(entry.data ?? ''), 'utf8');
    const crc = zlib.crc32(uncompressed) >>> 0;
    const method = entry.method ?? 0;
    const payload =
      entry.rawPayload ??
      (method === 8 ? zlib.deflateRawSync(uncompressed) : uncompressed);

    const declaredRaw =
      entry.declaredUncompressedSize ??
      (overrideUncompressedSize ?? uncompressed.length);
    const useZip64Size = declaredRaw >= 0xffffffff;

    let cdExtra = Buffer.alloc(0);
    if (useZip64Size) {
      cdExtra = Buffer.alloc(12);
      cdExtra.writeUInt16LE(0x0001, 0);
      cdExtra.writeUInt16LE(8, 2);
      cdExtra.writeBigUInt64LE(BigInt(declaredRaw), 4);
    }

    const local = Buffer.alloc(30 + nameBuf.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(useZip64Size ? 45 : 20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(payload.length, 18);
    local.writeUInt32LE(useZip64Size ? 0xffffffff : declaredRaw, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    nameBuf.copy(local, 30);

    localParts.push(local, payload);

    const central = Buffer.alloc(46 + nameBuf.length + cdExtra.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(useZip64Size ? 45 : 20, 4);
    central.writeUInt16LE(useZip64Size ? 45 : 20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(payload.length, 20);
    central.writeUInt32LE(useZip64Size ? 0xffffffff : declaredRaw, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(cdExtra.length, 30);
    central.writeUInt32LE(offset, 42);
    nameBuf.copy(central, 46);
    if (cdExtra.length) cdExtra.copy(central, 46 + nameBuf.length);

    centralParts.push(central);
    offset += local.length + payload.length;
  }

  const centralSize = centralParts.reduce((s, p) => s + p.length, 0);
  const trailer = [];

  if (zip64Entries !== null) {
    const z64Offset = offset + centralSize;
    const z64Eocd = Buffer.alloc(56);
    z64Eocd.writeUInt32LE(0x06064b50, 0);
    z64Eocd.writeBigUInt64LE(44n, 4);
    z64Eocd.writeUInt16LE(45, 12);
    z64Eocd.writeUInt16LE(45, 14);
    z64Eocd.writeBigUInt64LE(BigInt(zip64Entries), 24);
    z64Eocd.writeBigUInt64LE(BigInt(zip64Entries), 32);
    z64Eocd.writeBigUInt64LE(BigInt(centralSize), 40);
    z64Eocd.writeBigUInt64LE(BigInt(offset), 48);

    const z64Loc = Buffer.alloc(20);
    z64Loc.writeUInt32LE(0x07064b50, 0);
    z64Loc.writeBigUInt64LE(BigInt(z64Offset), 8);
    z64Loc.writeUInt32LE(1, 16);

    trailer.push(z64Eocd, z64Loc);
  }

  const count = zip64Entries !== null ? 0xffff : (overrideEntryCount ?? centralParts.length);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(count, 8);
  eocd.writeUInt16LE(count, 10);
  eocd.writeUInt32LE(centralSize, 12);
  eocd.writeUInt32LE(offset, 16);
  trailer.push(eocd);

  return Buffer.concat([...localParts, ...centralParts, ...trailer]);
}

async function populateRealisticArchive(archiveDir) {
  const binaryEpub = Buffer.from(Array.from({ length: 256 }, (_, i) => i));

  await writeFileEnsuringDir(
    path.join(archiveDir, 'books', 'w-café', 'meta.json'),
    JSON.stringify({
      id: 'w-café',
      title: 'Mémoires d’un Café',
      author: 'Jean-Luc Écrivain',
      year: 1924,
      language: 'fr',
    }, null, 2) + '\n'
  );
  await writeFileEnsuringDir(path.join(archiveDir, 'books', 'w-café', 'source.epub'), binaryEpub);
  await writeFileEnsuringDir(
    path.join(archiveDir, 'books', 'w-café', 'text', '001.json'),
    JSON.stringify({
      id: 't-café-1',
      title: 'Chapitre I — L’Aube',
      blocks: [{ id: 't-café-1:1', kind: 'p', text: 'Il pleuvait doucement sur les quais.' }],
      footnotes: [],
    }, null, 2) + '\n'
  );

  await writeFileEnsuringDir(
    path.join(archiveDir, 'notes', 'w-café.jsonl'),
    [
      JSON.stringify({ id: 'a-1', textId: 't-café-1', block: 't-café-1:1', kind: 'mark', quote: 'Il pleuvait' }),
      JSON.stringify({ id: 'a-2', textId: 't-café-1', block: 't-café-1:1', kind: 'note', quote: 'les quais', note: 'Echoes the river motif.' }),
    ].join('\n') + '\n'
  );

  await writeFileEnsuringDir(
    path.join(archiveDir, 'manuscripts', 'ms-日本語', 'manuscript.json'),
    JSON.stringify({ id: 'ms-日本語', title: '静かな図書館', kind: 'novel' }, null, 2) + '\n'
  );
  await writeFileEnsuringDir(
    path.join(archiveDir, 'manuscripts', 'ms-日本語', '01-序章.md'),
    '# 序章\n\n朝の光が書棚に差し込む — a quiet room.\n'
  );

  await writeFileEnsuringDir(
    path.join(archiveDir, 'memory', 'yours', '2026-05-01-élan-vital.md'),
    '---\nid: h-2026-05-01\ndate: 2026-05-01\ntitle: Élan vital\n---\n\nRemember to revisit chapter one.\n'
  );
  await writeFileEnsuringDir(
    path.join(archiveDir, 'memory', 'agents', 'claude', 'understanding.jsonl'),
    JSON.stringify({ id: 'cl-u-01', kind: 'understanding', title: 'Water motif', text: 'Rain recurs across chapters.' }) + '\n'
  );

  await writeFileEnsuringDir(
    path.join(archiveDir, 'summons', 's-01.json'),
    JSON.stringify({
      id: 's-01',
      date: '2026-05-02',
      agent: 'claude',
      prompt: 'Trace the river imagery.',
      response: ['It opens on the quays.'],
    }, null, 2) + '\n'
  );

  await writeFileEnsuringDir(
    path.join(archiveDir, 'arrangements', 'arr-01.json'),
    JSON.stringify({ id: 'arr-01', agent: 'claude', request: 'Wider margins', do: [] }) + '\n'
  );

  await writeFileEnsuringDir(
    path.join(archiveDir, 'scholar', 'sources', 'refs.json'),
    JSON.stringify([{ id: 'src-1', title: 'Paris Notebooks' }]) + '\n'
  );

  await writeFileEnsuringDir(
    path.join(archiveDir, 'state.json'),
    JSON.stringify({ theme: 'mordant', lastPlace: 'reader', reading: { 't-café-1': 1 } }, null, 2) + '\n'
  );

  await writeFileEnsuringDir(path.join(archiveDir, 'custom', 'empty.txt'), Buffer.alloc(0));
  await writeFileEnsuringDir(path.join(archiveDir, 'custom', 'extra-note.txt'), 'Keep every user file.\n');

  // Transient .tmp files, .trash/ snapshots, and rebuildable .alexandria/ caches must be skipped by default.
  await writeFileEnsuringDir(path.join(archiveDir, '.state.json.1234.abcdef.tmp'), 'partial');
  await writeFileEnsuringDir(path.join(archiveDir, 'books', 'w-café', 'meta.json.tmp'), 'partial');
  await writeFileEnsuringDir(path.join(archiveDir, '.trash', 'pre-restore-old', 'old.txt'), 'old trash');
  await writeFileEnsuringDir(path.join(archiveDir, '.alexandria', 'index.sqlite'), 'rebuildable cache');
  await writeFileEnsuringDir(path.join(archiveDir, '.alexandria', 'undo.json'), '[]\n');

  return { binaryEpub };
}

function isoWeekKey(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const dayNum = dt.getUTCDay() || 7;
  dt.setUTCDate(dt.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(dt.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((dt - yearStart) / 86_400_000 + 1) / 7);
  return `${dt.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

const rootTmp = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-backup-test-'));

try {
  await check('full round-trip backup + restore on realistic Unicode archive', async () => {
    const srcArchive = path.join(rootTmp, 'rt-src');
    const dstArchive = path.join(rootTmp, 'rt-dst');
    const outDir = path.join(rootTmp, 'rt-backups');
    const { binaryEpub } = await populateRealisticArchive(srcArchive);

    const beforeFiles = await listAllFilesRel(srcArchive);

    const created = await createArchiveBackup(srcArchive, {
      destDir: outDir,
      now: new Date('2026-06-15T10:30:00Z'),
    });

    // Source archive must never be modified.
    const afterFiles = await listAllFilesRel(srcArchive);
    assert.deepEqual(afterFiles, beforeFiles);

    assert.ok(BACKUP_FILENAME_RE.test(created.filename), `Unexpected filename: ${created.filename}`);
    assert.equal(created.filename, `alexandria-backup-${created.archiveId}-2026-06-15.zip`);
    assert.equal(created.manifest.format, 'alexandria-archive-backup');
    assert.equal(created.manifest.version, 1);
    assert.equal(created.manifest.createdAt, '2026-06-15T10:30:00.000Z');
    assert.deepEqual(created.manifest.counts, {
      works: 1,
      manuscripts: 1,
      annotations: 2,
      memories: 1,
      notes: 0,
      summons: 1,
      files: 14,
    });
    assert.equal(created.fileCount, 14);

    // Must exclude .tmp, .trash/, and .alexandria/ cache files.
    const archivedPaths = created.manifest.files.map((f) => f.path);
    assert.ok(!archivedPaths.some((p) => p.endsWith('.tmp')));
    assert.ok(!archivedPaths.some((p) => p.startsWith('.trash/')));
    assert.ok(!archivedPaths.some((p) => p === '.alexandria' || p.startsWith('.alexandria/')));
    assert.ok(archivedPaths.includes('books/w-café/source.epub'));
    assert.ok(archivedPaths.includes('manuscripts/ms-日本語/01-序章.md'));
    assert.ok(archivedPaths.includes('arrangements/arr-01.json'));
    assert.ok(archivedPaths.includes('scholar/sources/refs.json'));
    assert.ok(archivedPaths.includes('custom/empty.txt'));

    // Standard ZIP interoperability check with AdmZip.
    const adm = new AdmZip(created.buffer);
    const admNames = adm.getEntries().map((e) => e.entryName);
    assert.ok(admNames.includes('backup-manifest.json'));
    assert.ok(admNames.includes('archive/state.json'));

    // Inspect both Buffer and file path.
    const inspectedBuf = await inspectBackup(created.buffer);
    assert.equal(inspectedBuf.ok, true);
    assert.equal(inspectedBuf.fileCount, 14);
    assert.equal(inspectedBuf.totalBytes, created.totalBytes);

    const inspectedFile = await inspectBackup(created.path);
    assert.equal(inspectedFile.ok, true);
    assert.deepEqual(inspectedFile.manifest, created.manifest);

    // Restore to fresh directory and verify byte-for-byte equality.
    const restored = await restoreArchiveBackup(dstArchive, created.path);
    assert.equal(restored.ok, true);
    assert.equal(restored.restoredFiles, 14);
    assert.ok(restored.preservedAt.includes(path.join('.trash', 'pre-restore-')));

    for (const item of created.manifest.files) {
      const srcBytes = await fs.readFile(path.join(srcArchive, ...item.path.split('/')));
      const dstBytes = await fs.readFile(path.join(dstArchive, ...item.path.split('/')));
      assert.ok(dstBytes.equals(srcBytes), `Mismatch on ${item.path}`);
    }
    const restoredEpub = await fs.readFile(path.join(dstArchive, 'books', 'w-café', 'source.epub'));
    assert.ok(restoredEpub.equals(binaryEpub));

    // Verify Alexandria's archive loader reads everything cleanly.
    const loaded = await loadArchive(dstArchive);
    assert.equal(loaded.works.length, 1);
    assert.equal(loaded.works[0].title, 'Mémoires d’un Café');
    assert.equal(loaded.annotations.length, 2);
    assert.equal(loaded.manuscripts.length, 1);
    assert.equal(loaded.memories.length, 1);
    assert.equal(loaded.summons.length, 1);
    assert.equal(loaded.state.theme, 'mordant');
  });

  await check('restore preserves existing archive files verbatim in .trash/pre-restore-... and allows recovery', async () => {
    const backupSrc = path.join(rootTmp, 'preserve-backup-src');
    const target = path.join(rootTmp, 'preserve-target');

    await writeFileEnsuringDir(path.join(backupSrc, 'state.json'), JSON.stringify({ theme: 'new-theme' }) + '\n');
    await writeFileEnsuringDir(path.join(backupSrc, 'custom', 'from-backup.txt'), 'restored content\n');
    const backup = await createArchiveBackup(backupSrc);

    // Populate target with irreplaceable user writing.
    await writeFileEnsuringDir(path.join(target, 'state.json'), JSON.stringify({ theme: 'old-theme' }) + '\n');
    await writeFileEnsuringDir(
      path.join(target, 'manuscripts', 'ms-draft', '01-draft.md'),
      'These words must never be lost.\n'
    );
    await writeFileEnsuringDir(path.join(target, 'custom', 'only-in-target.txt'), 'precious original\n');

    const res = await restoreArchiveBackup(target, backup.buffer);
    assert.equal(res.ok, true);
    assert.ok(res.preservedAt.startsWith(path.join(target, '.trash', 'pre-restore-')));

    // Target now has backup's files and no leftover old file at live root.
    assert.equal(await fs.readFile(path.join(target, 'custom', 'from-backup.txt'), 'utf8'), 'restored content\n');
    await assert.rejects(() => fs.access(path.join(target, 'custom', 'only-in-target.txt')));

    // Preserved snapshot has every original file verbatim.
    assert.equal(
      await fs.readFile(path.join(res.preservedAt, 'manuscripts', 'ms-draft', '01-draft.md'), 'utf8'),
      'These words must never be lost.\n'
    );
    assert.equal(
      await fs.readFile(path.join(res.preservedAt, 'custom', 'only-in-target.txt'), 'utf8'),
      'precious original\n'
    );
    assert.equal(
      JSON.parse(await fs.readFile(path.join(res.preservedAt, 'state.json'), 'utf8')).theme,
      'old-theme'
    );

    // Recover the preserved snapshot back into target using backup + restore.
    const recoveryBackup = await createArchiveBackup(res.preservedAt);
    const recovered = await restoreArchiveBackup(target, recoveryBackup.buffer);
    assert.equal(recovered.ok, true);
    assert.equal(
      await fs.readFile(path.join(target, 'manuscripts', 'ms-draft', '01-draft.md'), 'utf8'),
      'These words must never be lost.\n'
    );
    assert.equal(
      await fs.readFile(path.join(target, 'custom', 'only-in-target.txt'), 'utf8'),
      'precious original\n'
    );
  });

  await check('failed step-3 rollback never deletes unmoved files in preservedAt and names preservedAt in error', async () => {
    const a = path.join(rootTmp, 'fail-step3-rollback');
    await writeFileEnsuringDir(path.join(a, 'books', 'w-a', 'meta.json'), '{}');
    await writeFileEnsuringDir(path.join(a, 'memory', 'yours', 'x.md'), 'mine');
    const zip = (await createArchiveBackup(a)).buffer;

    await writeFileEnsuringDir(path.join(a, 'memory', 'yours', 'new.md'), 'written after the backup');
    await fs.mkdir(path.join(a, 'notes'), { recursive: true });

    const origRename = fs.rename;
    let caughtErr = null;
    try {
      fs.rename = async (s, d) => {
        if (path.basename(s) === 'notes' && d.includes('pre-restore')) {
          throw Object.assign(new Error('lock on notes'), { code: 'EIO' });
        }
        if (path.basename(s) === 'memory' && s.includes('pre-restore')) {
          throw Object.assign(new Error('lock on memory rollback'), { code: 'EIO' });
        }
        return origRename(s, d);
      };
      await restoreArchiveBackup(a, zip);
    } catch (err) {
      caughtErr = err;
    } finally {
      fs.rename = origRename;
    }

    assert.ok(caughtErr, 'Expected restoreArchiveBackup to throw');
    assert.ok(caughtErr.preservedAt, 'Expected error.preservedAt to be set');
    assert.ok(caughtErr.message.includes(caughtErr.preservedAt), 'Error message should name preservedAt');

    // Both memory files MUST still exist inside preservedAt!
    assert.equal(await fs.readFile(path.join(caughtErr.preservedAt, 'memory', 'yours', 'x.md'), 'utf8'), 'mine');
    assert.equal(
      await fs.readFile(path.join(caughtErr.preservedAt, 'memory', 'yours', 'new.md'), 'utf8'),
      'written after the backup'
    );

    // Recovery brings them straight back to live archive once lock clears.
    const rec = await recoverInterruptedRestore(a);
    assert.equal(rec.recovered, true);
    assert.equal(await fs.readFile(path.join(a, 'memory', 'yours', 'x.md'), 'utf8'), 'mine');
    assert.equal(await fs.readFile(path.join(a, 'memory', 'yours', 'new.md'), 'utf8'), 'written after the backup');
  });

  await check('rollback during step 4 preserves concurrently written user files instead of deleting them', async () => {
    const a = path.join(rootTmp, 'concurrent-write-rollback');
    await writeFileEnsuringDir(path.join(a, 'notes', 'w-a.jsonl'), '{"id":"a-1"}\n');
    const zip = (await createArchiveBackup(a)).buffer;

    const origRename = fs.rename;
    let injected = false;
    let caughtErr = null;
    try {
      fs.rename = async (s, d) => {
        if (!injected && s.includes('.staging-restore') && d === path.join(a, 'notes')) {
          injected = true;
          await writeFileEnsuringDir(path.join(a, 'notes', 'w-new.jsonl'), 'typed during restore\n');
          throw Object.assign(new Error('concurrent directory conflict'), { code: 'EEXIST' });
        }
        return origRename(s, d);
      };
      await restoreArchiveBackup(a, zip);
    } catch (err) {
      caughtErr = err;
    } finally {
      fs.rename = origRename;
    }

    assert.ok(caughtErr, 'Expected restoreArchiveBackup to throw');
    assert.ok(caughtErr.interruptedFilesAt, 'Expected concurrent write to be preserved in interruptedFilesAt');
    // Original file is restored back live.
    assert.equal(await fs.readFile(path.join(a, 'notes', 'w-a.jsonl'), 'utf8'), '{"id":"a-1"}\n');
    // Concurrently written note is preserved verbatim in .trash/interrupted-restore-...!
    assert.equal(
      await fs.readFile(path.join(caughtErr.interruptedFilesAt, 'notes', 'w-new.jsonl'), 'utf8'),
      'typed during restore\n'
    );
  });

  await check('restore rolls back cleanly if an error occurs mid-restore', async () => {
    const src = path.join(rootTmp, 'rollback-src');
    const target = path.join(rootTmp, 'rollback-target');

    await writeFileEnsuringDir(path.join(src, 'state.json'), JSON.stringify({ version: 'new' }) + '\n');
    const backup = await createArchiveBackup(src);

    await writeFileEnsuringDir(path.join(target, 'state.json'), JSON.stringify({ version: 'original' }) + '\n');
    await writeFileEnsuringDir(path.join(target, 'notes', 'keep.jsonl'), '{"id":"a-1"}\n');

    await assert.rejects(
      () =>
        restoreArchiveBackup(target, backup.buffer, {
          _beforeFinalize: async () => {
            throw new Error('Simulated disk failure');
          },
        }),
      /Simulated disk failure/
    );

    // Original archive files must be back in place intact.
    assert.equal(
      JSON.parse(await fs.readFile(path.join(target, 'state.json'), 'utf8')).version,
      'original'
    );
    assert.equal(await fs.readFile(path.join(target, 'notes', 'keep.jsonl'), 'utf8'), '{"id":"a-1"}\n');
  });

  await check('crash recovery marker and recoverInterruptedRestore recover a mid-restore crash', async () => {
    const a = path.join(rootTmp, 'crash-recovery');
    const trashRoot = path.join(a, '.trash');
    const preservedAt = path.join(trashRoot, 'pre-restore-2026-06-15T12-00-00-abcd1234');
    const stagingDir = path.join(trashRoot, '.staging-restore-2026-06-15T12-00-00-abcd1234');
    const markerPath = path.join(trashRoot, '.restore-in-progress.json');

    // Simulate process killed midway through step 4: original files are in preservedAt,
    // one partial staged file landed in live root, stagingDir remains, and marker exists.
    await writeFileEnsuringDir(path.join(preservedAt, 'books', 'w-1', 'meta.json'), '{"title":"My Library"}\n');
    await writeFileEnsuringDir(path.join(preservedAt, 'memory', 'yours', 'entry.md'), 'Original memory\n');
    await writeFileEnsuringDir(path.join(stagingDir, 'state.json'), '{"theme":"staged"}\n');
    await writeFileEnsuringDir(path.join(a, 'state.json'), '{"theme":"partial-staged"}\n');
    await writeFileEnsuringDir(
      markerPath,
      JSON.stringify({
        version: 1,
        startedAt: '2026-06-15T12:00:00.000Z',
        phase: 'applying',
        preservedAt,
        stagingDir,
      }) + '\n'
    );

    // Starting a new restore while an interrupted restore marker exists must refuse with 409.
    const dummySrc = path.join(rootTmp, 'crash-dummy-src');
    await fs.mkdir(dummySrc, { recursive: true });
    const emptyZip = (await createArchiveBackup(dummySrc)).buffer;
    await assert.rejects(
      () => restoreArchiveBackup(a, emptyZip),
      (err) => err && err.statusCode === 409
    );

    // recoverInterruptedRestore restores original library, moves partial live file to trash, cleans marker & staging.
    const rec = await recoverInterruptedRestore(a);
    assert.equal(rec.recovered, true);
    assert.ok(rec.movedInterruptedTo);
    assert.equal(await fs.readFile(path.join(a, 'books', 'w-1', 'meta.json'), 'utf8'), '{"title":"My Library"}\n');
    assert.equal(await fs.readFile(path.join(a, 'memory', 'yours', 'entry.md'), 'utf8'), 'Original memory\n');
    assert.equal(await fs.readFile(path.join(rec.movedInterruptedTo, 'state.json'), 'utf8'), '{"theme":"partial-staged"}\n');
    await assert.rejects(() => fs.access(markerPath));
    await assert.rejects(() => fs.access(stagingDir));

    // Calling recoverInterruptedRestore again when healthy is a clean no-op.
    const rec2 = await recoverInterruptedRestore(a);
    assert.equal(rec2.recovered, false);
    assert.equal(rec2.reason, 'none');
  });

  await check('A: recoverInterruptedRestore is idempotent across retries and works after moving archiveDir', async () => {
    // 1. Retrying recovery after a lock must NOT move already-recovered files back to .trash.
    const a = path.join(rootTmp, 'idempotent-recover');
    await writeFileEnsuringDir(path.join(a, 'books', 'w-a', 'meta.json'), '{}');
    await writeFileEnsuringDir(path.join(a, 'memory', 'yours', 'x.md'), 'mine');
    await writeFileEnsuringDir(path.join(a, 'notes', 'w-a.jsonl'), '{}\n');

    const trash = path.join(a, '.trash');
    const preName = 'pre-restore-2026-06-15T12-00-00-aabbccdd';
    const pre = path.join(trash, preName);
    await fs.mkdir(pre, { recursive: true });
    for (const n of await fs.readdir(a)) {
      if (n !== '.trash') await fs.rename(path.join(a, n), path.join(pre, n));
    }
    await writeFileEnsuringDir(
      path.join(trash, '.restore-in-progress.json'),
      JSON.stringify({ version: 1, phase: 'applying', preservedName: preName })
    );

    const origRename = fs.rename;
    try {
      fs.rename = async (s, d) => {
        if (s === path.join(pre, 'notes')) {
          throw Object.assign(new Error('lock'), { code: 'EIO' });
        }
        return origRename(s, d);
      };
      await assert.rejects(() => recoverInterruptedRestore(a));
    } finally {
      fs.rename = origRename;
    }

    // Retry recovery once lock clears: books and memory MUST remain live, and notes returns too.
    const retryRes = await recoverInterruptedRestore(a);
    assert.equal(retryRes.recovered, true);
    assert.equal(await fs.readFile(path.join(a, 'books', 'w-a', 'meta.json'), 'utf8'), '{}');
    assert.equal(await fs.readFile(path.join(a, 'memory', 'yours', 'x.md'), 'utf8'), 'mine');
    assert.equal(await fs.readFile(path.join(a, 'notes', 'w-a.jsonl'), 'utf8'), '{}\n');

    // 2. Moving/renaming archiveDir while marker is pending still recovers cleanly via relative names.
    const beforeMove = path.join(rootTmp, 'move-before');
    const afterMove = path.join(rootTmp, 'move-after');
    await writeFileEnsuringDir(path.join(beforeMove, 'memory', 'yours', 'stay.md'), 'survived move\n');
    const zip = (await createArchiveBackup(beforeMove)).buffer;

    const origRename2 = fs.rename;
    try {
      fs.rename = async (s, d) => {
        if (s.includes('.staging-restore') && d === path.join(beforeMove, 'memory')) {
          throw new Error('simulated crash');
        }
        return origRename2(s, d);
      };
      await restoreArchiveBackup(beforeMove, zip).catch(() => {});
    } finally {
      fs.rename = origRename2;
    }

    // Manually simulate an unfinished marker written with relative preservedName, then rename folder.
    const movedTrash = path.join(beforeMove, '.trash');
    const pre2Name = 'pre-restore-moved-11223344';
    await fs.mkdir(path.join(movedTrash, pre2Name), { recursive: true });
    await fs.rename(path.join(beforeMove, 'memory'), path.join(movedTrash, pre2Name, 'memory'));
    await writeFileEnsuringDir(
      path.join(movedTrash, '.restore-in-progress.json'),
      JSON.stringify({ version: 1, phase: 'applying', preservedName: pre2Name })
    );
    await fs.rename(beforeMove, afterMove);

    const movedRec = await recoverInterruptedRestore(afterMove);
    assert.equal(movedRec.recovered, true);
    assert.equal(await fs.readFile(path.join(afterMove, 'memory', 'yours', 'stay.md'), 'utf8'), 'survived move\n');
  });

  await check('B: streaming backup, inspect, and restore work via FileHandle without fs.readFile on ZIP', async () => {
    const src = path.join(rootTmp, 'stream-src');
    const outDir = path.join(rootTmp, 'stream-out');
    const dst = path.join(rootTmp, 'stream-dst');

    // Create > 4 MiB precompressed .epub (stored streaming) + > 4 MiB compressible .txt (deflated streaming).
    const bigEpub = crypto.randomBytes(5 * 1024 * 1024 + 123);
    const bigText = Buffer.from('Alexandria streaming backup test line.\n'.repeat(140_000), 'utf8'); // > 5 MiB
    assert.ok(bigText.length > 4 * 1024 * 1024);

    await writeFileEnsuringDir(path.join(src, 'books', 'w-big', 'meta.json'), JSON.stringify({ id: 'w-big', title: 'Big Book' }) + '\n');
    await writeFileEnsuringDir(path.join(src, 'books', 'w-big', 'source.epub'), bigEpub);
    await writeFileEnsuringDir(path.join(src, 'custom', 'large-notes.txt'), bigText);

    const created = await createArchiveBackup(src, { destDir: outDir, returnBuffer: false });
    assert.equal(created.buffer, null);
    assert.ok(created.size > 5 * 1024 * 1024);
    assert.equal(created.fileCount, 3);

    // Assert inspectBackup and restoreArchiveBackup NEVER call fs.readFile on the backup ZIP path!
    const origReadFile = fs.readFile;
    let readFileCalledOnZip = false;
    try {
      fs.readFile = async (p, ...rest) => {
        if (typeof p === 'string' && path.resolve(p) === path.resolve(created.path)) {
          readFileCalledOnZip = true;
        }
        return origReadFile(p, ...rest);
      };

      const inspected = await inspectBackup(created.path);
      assert.equal(inspected.ok, true);
      assert.equal(inspected.fileCount, 3);
      assert.equal(inspected.totalBytes, created.totalBytes);

      const restored = await restoreArchiveBackup(dst, created.path);
      assert.equal(restored.ok, true);
      assert.equal(restored.restoredFiles, 3);
    } finally {
      fs.readFile = origReadFile;
    }

    assert.equal(readFileCalledOnZip, false, 'inspectBackup/restoreArchiveBackup must use FileHandle, never fs.readFile on the ZIP');

    // Verify byte-for-byte integrity of both streamed files.
    assert.ok((await fs.readFile(path.join(dst, 'books', 'w-big', 'source.epub'))).equals(bigEpub));
    assert.ok((await fs.readFile(path.join(dst, 'custom', 'large-notes.txt'))).equals(bigText));
  });

  await check('C: createArchiveBackup refuses and runScheduledBackupIfDue skips when restore marker exists', async () => {
    const a = path.join(rootTmp, 'half-restored-archive');
    const d = path.join(rootTmp, 'half-restored-backups');
    await writeFileEnsuringDir(path.join(a, 'memory', 'yours', 'x.md'), 'mine\n');
    await updateBackupSettings(a, { enabled: true, folder: d });

    // Place an active restore marker simulating a killed restore.
    const preName = 'pre-restore-2026-06-15T12-00-00-deadbeef';
    await writeFileEnsuringDir(path.join(a, '.trash', preName, 'memory', 'yours', 'x.md'), 'mine\n');
    await writeFileEnsuringDir(
      path.join(a, '.trash', '.restore-in-progress.json'),
      JSON.stringify({ version: 1, phase: 'applying', preservedName: preName })
    );

    await assert.rejects(
      () => createArchiveBackup(a, { destDir: d }),
      (err) => err && err.statusCode === 409
    );

    const sched = await runScheduledBackupIfDue(a, { now: new Date('2026-06-16T10:00:00Z') });
    assert.equal(sched.ran, false);
    assert.equal(sched.reason, 'restore-in-progress');
    assert.equal((await listBackups(d)).length, 0);
  });

  await check('D: file saved concurrently during a successful restore is preserved in .trash/interrupted-restore-* instead of overwritten', async () => {
    const a = path.join(rootTmp, 'concurrent-success-restore');
    await writeFileEnsuringDir(path.join(a, 'books', 'w-1', 'meta.json'), '{"title":"Book"}\n');
    await writeFileEnsuringDir(path.join(a, 'state.json'), '{"place":"old"}\n');
    const zip = (await createArchiveBackup(a)).buffer;

    // Inject a concurrent state.json write while books is being moved into place, before state.json moves.
    const origRename = fs.rename;
    let injected = false;
    let res;
    try {
      fs.rename = async (s, d) => {
        const ret = await origRename(s, d);
        if (!injected && s.includes('.staging-restore') && d === path.join(a, 'books')) {
          injected = true;
          await writeFileEnsuringDir(path.join(a, 'state.json'), '{"place":"typed-during-restore"}\n');
        }
        return ret;
      };
      res = await restoreArchiveBackup(a, zip);
    } finally {
      fs.rename = origRename;
    }

    assert.equal(res.ok, true);
    assert.ok(res.interruptedFilesAt, 'Expected interruptedFilesAt to record concurrently saved file');
    // Restored state.json is live, AND concurrently written state.json is preserved verbatim in .trash!
    assert.equal(await fs.readFile(path.join(a, 'state.json'), 'utf8'), '{"place":"old"}\n');
    assert.equal(
      await fs.readFile(path.join(res.interruptedFilesAt, 'state.json'), 'utf8'),
      '{"place":"typed-during-restore"}\n'
    );
  });

  await check('E & F: backup-settings.json stays local across restore, and copied or restored archives get distinct backup tags', async () => {
    const a = path.join(rootTmp, 'ef-arch-a');
    const b = path.join(rootTmp, 'ef-arch-b');
    const c = path.join(rootTmp, 'ef-arch-c-copy');
    const sharedDir = path.join(rootTmp, 'ef-shared-backups');

    // F: Make an older backup BEFORE daily backups are enabled.
    await writeFileEnsuringDir(path.join(a, 'memory', 'yours', 'a.md'), 'original A\n');
    const olderBackup = await createArchiveBackup(a);

    // Enable automatic backups on A, then restore olderBackup into A.
    await updateBackupSettings(a, { enabled: true, folder: sharedDir });
    await restoreArchiveBackup(a, olderBackup.buffer);
    const afterRestoreSettings = await getBackupSettings(a);
    assert.equal(afterRestoreSettings.enabled, true, 'Restoring an older backup must not disable daily backups');
    assert.equal(afterRestoreSettings.folder, path.resolve(sharedDir));

    // Also verify new backups exclude backup-settings.json and restore never restores .alexandria/ caches.
    const newBackupA = await createArchiveBackup(a);
    assert.ok(
      !newBackupA.manifest.files.some((f) => f.path === 'backup-settings.json'),
      'backup-settings.json must stay local and not be packaged into backups'
    );

    const cachePayload = Buffer.from('stale cache', 'utf8');
    const cacheSha = crypto.createHash('sha256').update(cachePayload).digest('hex');
    const zipWithCache = buildRawZip([
      {
        name: 'backup-manifest.json',
        data: JSON.stringify({
          format: 'alexandria-archive-backup',
          version: 1,
          createdAt: '2026-11-01T00:00:00.000Z',
          counts: { works: 0, manuscripts: 0, annotations: 0, memories: 0, summons: 0, files: 1 },
          files: [{ path: '.alexandria/index.sqlite', size: cachePayload.length, sha256: cacheSha }],
        }),
      },
      { name: 'archive/.alexandria/index.sqlite', data: cachePayload },
    ]);
    const cacheDst = path.join(rootTmp, 'ef-cache-dst');
    await writeFileEnsuringDir(path.join(cacheDst, '.alexandria', 'old-index.sqlite'), 'old cache');
    const cacheRestore = await restoreArchiveBackup(cacheDst, zipWithCache);
    assert.equal(cacheRestore.ok, true);
    await assert.rejects(() => fs.access(path.join(cacheDst, '.alexandria')));

    // E1: Restore A's backup into B, configure B to share sharedDir -> B gets its own series!
    await restoreArchiveBackup(b, newBackupA.buffer);
    await writeFileEnsuringDir(path.join(b, 'memory', 'yours', 'b.md'), 'only in B\n');
    await updateBackupSettings(b, { enabled: true, folder: sharedDir });

    // E2: Raw OS-level copy of A (including backup-settings.json verbatim!) to C -> C STILL gets its own tag via path hash!
    await fs.cp(a, c, { recursive: true });
    await writeFileEnsuringDir(path.join(c, 'memory', 'yours', 'c.md'), 'only in C\n');

    const day = new Date('2026-11-01T10:00:00Z');
    const runA = await runScheduledBackupIfDue(a, { now: day });
    const runB = await runScheduledBackupIfDue(b, { now: day });
    const runC = await runScheduledBackupIfDue(c, { now: day });

    assert.equal(runA.ran, true);
    assert.equal(runB.ran, true, 'Restored archive B sharing backup folder must back up independently');
    assert.equal(runC.ran, true, 'OS-copied archive C with copied backup-settings.json must back up independently');
    assert.equal(new Set([runA.archiveId, runB.archiveId, runC.archiveId]).size, 3);
    assert.equal(new Set([runA.backup.filename, runB.backup.filename, runC.backup.filename]).size, 3);
  });

  await check('createArchiveBackup and inspectBackup enforce identical entry and byte limits (and support 500-book library limits)', async () => {
    assert.ok(MAX_BACKUP_ENTRIES >= 100_000, 'MAX_BACKUP_ENTRIES must support 500-book libraries');
    assert.ok(MAX_BACKUP_UNCOMPRESSED_BYTES >= 4 * 1024 * 1024 * 1024, 'MAX_BACKUP_UNCOMPRESSED_BYTES must be >= 4 GiB');

    const limArchive = path.join(rootTmp, 'limits-archive');
    for (let i = 1; i <= 5; i++) {
      await writeFileEnsuringDir(path.join(limArchive, 'custom', `f-${i}.txt`), 'x'.repeat(200));
    }

    // 5 files + 1 manifest = 6 ZIP entries. maxEntries=5 must fail at CREATE time, not only restore!
    await assert.rejects(
      () => createArchiveBackup(limArchive, { maxEntries: 5 }),
      (err) => err && err.statusCode === 400
    );

    // maxEntries=6 succeeds at create AND succeeds at inspect!
    const okEntries = await createArchiveBackup(limArchive, { maxEntries: 6 });
    const inspOk = await inspectBackup(okEntries.buffer, { maxEntries: 6 });
    assert.equal(inspOk.ok, true);
    assert.equal(inspOk.fileCount, 5);

    // Byte limit includes manifest + files: create must reject before emitting an un-restorable backup!
    await assert.rejects(
      () => createArchiveBackup(limArchive, { maxBytes: 1000 }),
      (err) => err && err.statusCode === 400
    );

    const exactBudget = okEntries.totalBytes + 4096;
    const okBytes = await createArchiveBackup(limArchive, { maxBytes: exactBudget });
    const inspBytes = await inspectBackup(okBytes.buffer, { maxBytes: exactBudget });
    assert.equal(inspBytes.ok, true);

    // Valid ZIP64 EOCD archive is parsed and verified cleanly.
    const emptyManifest = JSON.stringify({
      format: 'alexandria-archive-backup',
      version: 1,
      createdAt: '2026-06-15T00:00:00.000Z',
      counts: { works: 0, manuscripts: 0, annotations: 0, memories: 0, summons: 0, files: 0 },
      files: [],
    });
    const validZip64 = buildRawZip([{ name: 'backup-manifest.json', data: emptyManifest }], { zip64Entries: 1 });
    const inspZip64 = await inspectBackup(validZip64);
    assert.equal(inspZip64.ok, true);
    assert.equal(inspZip64.fileCount, 0);
  });

  await check('linked directories (symlinks / Windows junctions) are backed up, cycles are skipped safely, broken links fail loudly', async () => {
    const a = path.join(rootTmp, 'symlink-archive');
    const ext = path.join(rootTmp, 'symlink-ext-manuscripts');
    const dst = path.join(rootTmp, 'symlink-restored');

    await writeFileEnsuringDir(path.join(a, 'state.json'), '{"theme":"mordant"}\n');
    await writeFileEnsuringDir(path.join(ext, 'ms-a', '01-a.md'), 'my novel lives on another drive\n');

    const linkType = process.platform === 'win32' ? 'junction' : 'dir';
    await fs.symlink(ext, path.join(a, 'manuscripts'), linkType);
    // Add a symlink cycle pointing back to the archive root inside ext; must not infinite-loop!
    await fs.symlink(a, path.join(ext, 'loop-back'), linkType);

    const backup = await createArchiveBackup(a);
    const paths = backup.manifest.files.map((f) => f.path);
    assert.ok(paths.includes('state.json'));
    assert.ok(paths.includes('manuscripts/ms-a/01-a.md'), 'Linked manuscripts folder must be included in backup');

    const restored = await restoreArchiveBackup(dst, backup.buffer);
    assert.equal(restored.ok, true);
    assert.equal(
      await fs.readFile(path.join(dst, 'manuscripts', 'ms-a', '01-a.md'), 'utf8'),
      'my novel lives on another drive\n'
    );

    // Broken symlink must fail loudly with statusCode 400 instead of silently dropping files.
    const brokenArchive = path.join(rootTmp, 'broken-symlink-archive');
    await writeFileEnsuringDir(path.join(brokenArchive, 'state.json'), '{}\n');
    await fs.symlink(
      path.join(rootTmp, 'does-not-exist-target'),
      path.join(brokenArchive, 'manuscripts'),
      linkType
    );
    await assert.rejects(
      () => createArchiveBackup(brokenArchive),
      (err) => err && err.statusCode === 400 && /broken symlink/i.test(err.message)
    );
  });

  await check('two archives sharing one backup folder never block or thin each other', async () => {
    const archA = path.join(rootTmp, 'shared-arch-a');
    const archB = path.join(rootTmp, 'shared-arch-b');
    const sharedDir = path.join(rootTmp, 'shared-backup-dir');

    await writeFileEnsuringDir(path.join(archA, 'custom', 'a.txt'), 'archive A\n');
    await writeFileEnsuringDir(path.join(archB, 'custom', 'b.txt'), 'archive B\n');

    const setA = await updateBackupSettings(archA, { enabled: true, folder: sharedDir, keepDaily: 1, keepWeekly: 1, keepMonthly: 1 });
    const setB = await updateBackupSettings(archB, { enabled: true, folder: sharedDir, keepDaily: 1, keepWeekly: 1, keepMonthly: 1 });
    assert.notEqual(setA.archiveId, setB.archiveId);

    const day1 = new Date('2026-09-01T10:00:00Z');
    const runA1 = await runScheduledBackupIfDue(archA, { now: day1 });
    const runB1 = await runScheduledBackupIfDue(archB, { now: day1 });
    assert.equal(runA1.ran, true);
    assert.equal(runB1.ran, true, 'Second archive sharing folder must also back up on same day');
    assert.notEqual(runA1.backup.filename, runB1.backup.filename);

    // Running again on day 2 for A thins only A's older backup and NEVER removes B's backup!
    const day2 = new Date('2026-09-02T10:00:00Z');
    const runA2 = await runScheduledBackupIfDue(archA, { now: day2 });
    assert.equal(runA2.ran, true);

    const listA = await listBackups(sharedDir, { archiveId: setA.archiveId });
    const listB = await listBackups(sharedDir, { archiveId: setB.archiveId });
    assert.equal(listA.length, 1);
    assert.equal(listA[0].date, '2026-09-02');
    assert.equal(listB.length, 1, 'Archive B backup must survive Archive A thinning');
    assert.equal(listB[0].date, '2026-09-01');
  });

  await check('second same-day backup to destDir does not overwrite the earlier good backup by default', async () => {
    const a = path.join(rootTmp, 'no-overwrite-archive');
    const destDir = path.join(rootTmp, 'no-overwrite-backups');
    const now = new Date('2026-10-05T14:20:00Z');

    await writeFileEnsuringDir(path.join(a, 'memory', 'yours', '1.md'), 'first good copy\n');
    const first = await createArchiveBackup(a, { destDir, now });
    assert.equal(first.fileCount, 1);

    // Lose the file and back up again on the same day (even at the exact same timestamp!).
    await fs.unlink(path.join(a, 'memory', 'yours', '1.md'));
    const second = await createArchiveBackup(a, { destDir, now });
    const third = await createArchiveBackup(a, { destDir, now });

    assert.notEqual(second.filename, first.filename);
    assert.notEqual(third.filename, second.filename);
    assert.equal((await listBackups(destDir)).length, 3);

    // First backup must still exist untouched with the good file!
    const inspectedFirst = await inspectBackup(first.path);
    assert.equal(inspectedFirst.fileCount, 1);
    assert.equal(inspectedFirst.manifest.files[0].path, 'memory/yours/1.md');
  });

  await check('concurrent updateBackupSettings and putState never lose either write across 50 runs', async () => {
    const a = path.join(rootTmp, 'concurrent-state-archive');
    const backupDir = path.join(rootTmp, 'concurrent-state-backups');
    await writeFileEnsuringDir(path.join(a, 'state.json'), '{}\n');

    for (let i = 0; i < 50; i++) {
      const placeVal = `library-${i}`;
      const keepDailyVal = (i % 10) + 1;
      await Promise.all([
        updateBackupSettings(a, { enabled: true, folder: backupDir, keepDaily: keepDailyVal }),
        putState(a, { key: 'place', value: placeVal }),
      ]);
      const [{ state }, settings] = await Promise.all([getState(a), getBackupSettings(a)]);
      assert.equal(state.place, placeVal, `Lost putState write on iteration ${i}`);
      assert.equal(settings.enabled, true, `Lost backup enabled on iteration ${i}`);
      assert.equal(settings.keepDaily, keepDailyVal, `Lost backup keepDaily on iteration ${i}`);
    }
  });

  await check('empty archive backup and restore', async () => {
    const emptyDir = path.join(rootTmp, 'empty-src');
    const dstDir = path.join(rootTmp, 'empty-dst');
    await fs.mkdir(emptyDir, { recursive: true });
    await writeFileEnsuringDir(path.join(dstDir, 'custom', 'existing.txt'), 'existing data\n');

    const created = await createArchiveBackup(emptyDir);
    assert.equal(created.fileCount, 0);
    assert.equal(created.totalBytes, 0);
    assert.deepEqual(created.manifest.counts, {
      works: 0,
      manuscripts: 0,
      annotations: 0,
      memories: 0,
      notes: 0,
      summons: 0,
      files: 0,
    });

    const inspected = await inspectBackup(created.buffer);
    assert.equal(inspected.ok, true);
    assert.equal(inspected.fileCount, 0);
    assert.equal(inspected.totalBytes, 0);

    const restored = await restoreArchiveBackup(dstDir, created.buffer);
    assert.equal(restored.ok, true);
    assert.equal(restored.restoredFiles, 0);
    assert.equal(
      await fs.readFile(path.join(restored.preservedAt, 'custom', 'existing.txt'), 'utf8'),
      'existing data\n'
    );
    const booksStat = await fs.stat(path.join(dstDir, 'books'));
    assert.ok(booksStat.isDirectory());
  });

  await check('tampered and corrupted backups fail SHA-256/CRC checks and leave target untouched', async () => {
    const src = path.join(rootTmp, 'tamper-src');
    const target = path.join(rootTmp, 'tamper-target');
    await writeFileEnsuringDir(path.join(src, 'state.json'), JSON.stringify({ theme: 'mordant' }) + '\n');
    await writeFileEnsuringDir(path.join(target, 'state.json'), JSON.stringify({ theme: 'untouched' }) + '\n');

    const backup = await createArchiveBackup(src);

    // 1. Re-zip with modified file content (valid ZIP & CRC-32, invalid manifest SHA-256).
    const tamperedZip = new AdmZip(backup.buffer);
    tamperedZip.updateFile('archive/state.json', Buffer.from(JSON.stringify({ theme: 'evil' }) + '\n', 'utf8'));
    const tamperedBuf = tamperedZip.toBuffer();

    await assert.rejects(
      () => inspectBackup(tamperedBuf),
      (err) => err.statusCode === 400 && /size mismatch|SHA-256/i.test(err.message)
    );

    // 2. Same-length byte swap so size matches and ONLY SHA-256 catches it.
    const sameLenZip = new AdmZip(backup.buffer);
    sameLenZip.updateFile('archive/state.json', Buffer.from(JSON.stringify({ theme: 'mordanX' }) + '\n', 'utf8'));
    const sameLenBuf = sameLenZip.toBuffer();

    await assert.rejects(
      () => inspectBackup(sameLenBuf),
      (err) => err.statusCode === 400 && /SHA-256/i.test(err.message)
    );
    await assert.rejects(
      () => restoreArchiveBackup(target, sameLenBuf),
      (err) => err.statusCode === 400 && /SHA-256/i.test(err.message)
    );

    // 3. Extra smuggled file inside archive/ not in manifest.
    const smuggledZip = new AdmZip(backup.buffer);
    smuggledZip.addFile('archive/extra.txt', Buffer.from('smuggled', 'utf8'));
    await assert.rejects(
      () => inspectBackup(smuggledZip.toBuffer()),
      (err) => err.statusCode === 400
    );

    // 4. Random non-zip garbage.
    await assert.rejects(
      () => restoreArchiveBackup(target, Buffer.from('not a zip file at all')),
      (err) => err.statusCode === 400
    );

    // Target archive must be completely untouched (no .trash created, original state intact).
    const targetFiles = await listAllFilesRel(target);
    assert.deepEqual(targetFiles, ['state.json']);
    assert.equal(JSON.parse(await fs.readFile(path.join(target, 'state.json'), 'utf8')).theme, 'untouched');
    await assert.rejects(() => fs.access(path.join(target, '.trash')));
  });

  await check('hostile zips (path traversal, backslashes, null bytes, missing manifest, zip bombs) rejected before touching disk', async () => {
    const target = path.join(rootTmp, 'hostile-target');
    await writeFileEnsuringDir(path.join(target, 'keep.txt'), 'safe\n');

    const emptyManifest = JSON.stringify({
      format: 'alexandria-archive-backup',
      version: 1,
      createdAt: '2026-06-15T00:00:00.000Z',
      counts: { works: 0, manuscripts: 0, annotations: 0, memories: 0, summons: 0, files: 0 },
      files: [],
    });

    const hostileCases = [
      {
        label: 'dot-dot traversal',
        buf: buildRawZip([
          { name: 'backup-manifest.json', data: emptyManifest },
          { name: '../../evil.txt', data: 'pwned' },
        ]),
      },
      {
        label: 'archive prefix traversal',
        buf: buildRawZip([
          { name: 'backup-manifest.json', data: emptyManifest },
          { name: 'archive/books/../../../evil.txt', data: 'pwned' },
        ]),
      },
      {
        label: 'backslash traversal',
        buf: buildRawZip([
          { name: 'backup-manifest.json', data: emptyManifest },
          { name: 'archive/books\\..\\..\\evil.txt', data: 'pwned' },
        ]),
      },
      {
        label: 'absolute POSIX path',
        buf: buildRawZip([
          { name: 'backup-manifest.json', data: emptyManifest },
          { name: '/etc/passwd', data: 'root' },
        ]),
      },
      {
        label: 'Windows drive path',
        buf: buildRawZip([
          { name: 'backup-manifest.json', data: emptyManifest },
          { name: 'C:/Windows/win.ini', data: 'ini' },
        ]),
      },
      {
        label: 'null byte in entry path',
        buf: buildRawZip([
          { name: 'backup-manifest.json', data: emptyManifest },
          { name: Buffer.from('archive/state.json\0.txt', 'utf8'), data: '{}' },
        ]),
      },
      {
        label: 'missing manifest',
        buf: buildRawZip([{ name: 'archive/state.json', data: '{}' }]),
      },
      {
        label: 'zip bomb (> 4 GiB declared via ZIP64)',
        buf: buildRawZip(
          [{ name: 'backup-manifest.json', data: emptyManifest }],
          { overrideUncompressedSize: 5 * 1024 * 1024 * 1024 }
        ),
      },
      {
        label: 'zip bomb (> 100,000 entries declared via ZIP64)',
        buf: buildRawZip(
          [{ name: 'backup-manifest.json', data: emptyManifest }],
          { zip64Entries: 150_000 }
        ),
      },
      {
        label: 'lying header (actual inflated size differs from declared)',
        buf: buildRawZip([
          {
            name: 'backup-manifest.json',
            data: Buffer.from('A'.repeat(2048), 'utf8'),
            method: 8,
            declaredUncompressedSize: 10,
          },
        ]),
      },
    ];

    for (const tc of hostileCases) {
      await assert.rejects(
        () => restoreArchiveBackup(target, tc.buf),
        (err) => err && err.statusCode === 400,
        `Expected 400 rejection for ${tc.label}`
      );
    }

    assert.deepEqual(await listAllFilesRel(target), ['keep.txt']);
    await assert.rejects(() => fs.access(path.join(rootTmp, 'evil.txt')));
    await assert.rejects(() => fs.access(path.join(target, '.trash')));
  });

  await check('thinBackups GFS retention over 550 daily backups spanning 18 months (including legacy untagged names)', async () => {
    const folder = path.join(rootTmp, 'thin-folder');
    await fs.mkdir(folder, { recursive: true });

    // Generate 550 consecutive daily backups from 2025-01-01 to 2026-07-04.
    const startMs = Date.UTC(2025, 0, 1);
    const totalDays = 550;
    const allDates = [];
    for (let i = 0; i < totalDays; i++) {
      const d = new Date(startMs + i * 86_400_000);
      const dateStr = d.toISOString().slice(0, 10);
      allDates.push(dateStr);
      await fs.writeFile(path.join(folder, `alexandria-backup-${dateStr}.zip`), 'stub');
    }

    const latestDate = allDates[allDates.length - 1]; // 2026-07-04
    // Add a second timestamped backup on the latest day (must also be kept in daily tier).
    await fs.writeFile(path.join(folder, `alexandria-backup-${latestDate}-180000.zip`), 'stub2');

    // Add unrelated user files that must NEVER be touched.
    await fs.writeFile(path.join(folder, 'my-notes.txt'), 'personal note');
    await fs.writeFile(path.join(folder, 'vacation-photos.zip'), 'photos');
    await fs.writeFile(path.join(folder, 'alexandria-backup-2026-99-99.zip'), 'not valid date');
    await writeFileEnsuringDir(path.join(folder, 'other-dir', 'keep.txt'), 'nested');

    // Verify listBackups returns only valid Alexandria backups, newest first.
    const beforeList = await listBackups(folder);
    assert.equal(beforeList.length, totalDays + 1);
    assert.equal(beforeList[0].filename, `alexandria-backup-${latestDate}-180000.zip`);
    assert.equal(beforeList[1].filename, `alexandria-backup-${latestDate}.zip`);
    assert.equal(beforeList[beforeList.length - 1].date, '2025-01-01');

    const now = new Date(`${latestDate}T20:00:00Z`);
    const res = await thinBackups(folder, {
      keepDaily: 7,
      keepWeekly: 4,
      keepMonthly: 12,
      now,
    });

    assert.equal(res.kept.length + res.removed.length, totalDays + 1);

    const keptNames = new Set(res.kept.map((b) => b.filename));
    const keptDates = new Set(res.kept.map((b) => b.date));

    // 1. All backups from the 7 most recent days are kept (including both on latestDate).
    const expectedDailyDates = allDates.slice(-7);
    for (const d of expectedDailyDates) {
      assert.ok(keptNames.has(`alexandria-backup-${d}.zip`), `Missing daily backup ${d}`);
    }
    assert.ok(keptNames.has(`alexandria-backup-${latestDate}-180000.zip`), 'Missing second same-day backup');

    // 2. All 4 most recent ISO weeks are represented.
    const expectedWeeks = [];
    for (let i = allDates.length - 1; i >= 0 && expectedWeeks.length < 4; i--) {
      const wk = isoWeekKey(allDates[i]);
      if (!expectedWeeks.includes(wk)) expectedWeeks.push(wk);
    }
    const keptWeeks = new Set(res.kept.map((b) => isoWeekKey(b.date)));
    for (const wk of expectedWeeks) {
      assert.ok(keptWeeks.has(wk), `Missing weekly slot ${wk}`);
    }

    // 3. All 12 most recent calendar months are represented, and older months are removed.
    const expectedMonths = [];
    for (let i = allDates.length - 1; i >= 0 && expectedMonths.length < 12; i--) {
      const ym = allDates[i].slice(0, 7);
      if (!expectedMonths.includes(ym)) expectedMonths.push(ym);
    }
    const keptMonths = new Set(res.kept.map((b) => b.date.slice(0, 7)));
    assert.equal(keptMonths.size, 12);
    for (const ym of expectedMonths) {
      assert.ok(keptMonths.has(ym), `Missing monthly slot ${ym}`);
    }
    assert.ok(!keptDates.has('2025-07-31'), 'Month 13 should be thinned');
    assert.ok(!keptDates.has('2025-01-01'), 'Month 18 should be thinned');

    assert.ok(res.kept.length >= 16 && res.kept.length <= 24, `Unexpected kept count: ${res.kept.length}`);
    assert.ok(res.removed.length > 520);

    // Unrelated files must remain completely untouched.
    assert.equal(await fs.readFile(path.join(folder, 'my-notes.txt'), 'utf8'), 'personal note');
    assert.equal(await fs.readFile(path.join(folder, 'vacation-photos.zip'), 'utf8'), 'photos');
    assert.equal(await fs.readFile(path.join(folder, 'alexandria-backup-2026-99-99.zip'), 'utf8'), 'not valid date');
    assert.equal(await fs.readFile(path.join(folder, 'other-dir', 'keep.txt'), 'utf8'), 'nested');

    // Single-backup guarantee: thinBackups must NEVER delete the last backup.
    const singleDir = path.join(rootTmp, 'thin-single');
    await fs.mkdir(singleDir, { recursive: true });
    await fs.writeFile(path.join(singleDir, 'alexandria-backup-2020-01-01.zip'), 'only one');
    const singleRes = await thinBackups(singleDir, { keepDaily: 1, keepWeekly: 1, keepMonthly: 1, now });
    assert.equal(singleRes.kept.length, 1);
    assert.equal(singleRes.removed.length, 0);
    assert.equal(await fs.readFile(path.join(singleDir, 'alexandria-backup-2020-01-01.zip'), 'utf8'), 'only one');
  });

  await check('settings validation, legacy state.json.backup fallback, runScheduledBackupIfDue once-per-day, and scheduler', async () => {
    const archiveDir = path.join(rootTmp, 'sched-archive');
    const backupDir = path.join(rootTmp, 'sched-archive-backups'); // sibling sharing string prefix!
    await writeFileEnsuringDir(path.join(archiveDir, 'state.json'), JSON.stringify({ theme: 'mordant' }) + '\n');
    await writeFileEnsuringDir(path.join(archiveDir, 'custom', 'diary.txt'), 'Day one.\n');

    // Defaults.
    const initial = await getBackupSettings(archiveDir);
    assert.equal(initial.enabled, false);
    assert.equal(initial.folder, null);
    assert.equal(initial.keepDaily, 7);
    assert.equal(initial.keepWeekly, 4);
    assert.equal(initial.keepMonthly, 12);

    // Reject backup folder equal to or inside archiveDir.
    await assert.rejects(
      () => updateBackupSettings(archiveDir, { folder: archiveDir }),
      (err) => err.statusCode === 400
    );
    await assert.rejects(
      () => updateBackupSettings(archiveDir, { folder: path.join(archiveDir, 'backups') }),
      (err) => err.statusCode === 400
    );
    await assert.rejects(
      () => updateBackupSettings(archiveDir, { folder: path.join(archiveDir, 'books', 'nested') }),
      (err) => err.statusCode === 400
    );

    // Reject non-positive / non-integer retention limits.
    for (const bad of [0, -2, 1.5, '7', NaN]) {
      await assert.rejects(
        () => updateBackupSettings(archiveDir, { keepDaily: bad }),
        (err) => err.statusCode === 400
      );
    }

    // Legacy read-only fallback from state.json.backup when backup-settings.json does not exist.
    const legacyDir = path.join(rootTmp, 'legacy-settings-archive');
    await writeFileEnsuringDir(
      path.join(legacyDir, 'state.json'),
      JSON.stringify({ theme: 'mordant', backup: { enabled: true, folder: backupDir, keepDaily: 5 } }) + '\n'
    );
    const legacyRead = await getBackupSettings(legacyDir);
    assert.equal(legacyRead.enabled, true);
    assert.equal(legacyRead.keepDaily, 5);

    // Disabled -> does not run.
    const skippedDisabled = await runScheduledBackupIfDue(archiveDir, {
      now: new Date('2026-08-10T09:00:00Z'),
    });
    assert.equal(skippedDisabled.ran, false);
    assert.equal(skippedDisabled.reason, 'disabled');

    // Sibling folder sharing string prefix is allowed; state.json stays untouched.
    const updated = await updateBackupSettings(archiveDir, {
      enabled: true,
      folder: backupDir,
      keepDaily: 3,
      keepWeekly: 2,
      keepMonthly: 6,
    });
    assert.equal(updated.enabled, true);
    assert.equal(updated.folder, path.resolve(backupDir));
    const rawState = JSON.parse(await fs.readFile(path.join(archiveDir, 'state.json'), 'utf8'));
    assert.equal(rawState.theme, 'mordant');

    // First run on 2026-08-10 succeeds.
    const run1 = await runScheduledBackupIfDue(archiveDir, {
      now: new Date('2026-08-10T09:00:00Z'),
    });
    assert.equal(run1.ran, true);
    assert.equal(run1.date, '2026-08-10');
    assert.equal(run1.backup.filename, `alexandria-backup-${updated.archiveId}-2026-08-10.zip`);
    assert.equal(run1.settings.lastBackupFile, run1.backup.filename);
    assert.equal(run1.settings.lastBackupAt, '2026-08-10T09:00:00.000Z');
    const verified = await inspectBackup(run1.backup.path);
    assert.equal(verified.ok, true);

    // Second run on the same day is skipped.
    const run2 = await runScheduledBackupIfDue(archiveDir, {
      now: new Date('2026-08-10T21:45:00Z'),
    });
    assert.equal(run2.ran, false);
    assert.equal(run2.reason, 'already-backed-up-today');

    // Next day runs again.
    const run3 = await runScheduledBackupIfDue(archiveDir, {
      now: new Date('2026-08-11T08:00:00Z'),
    });
    assert.equal(run3.ran, true);
    assert.equal(run3.backup.filename, `alexandria-backup-${updated.archiveId}-2026-08-11.zip`);
    assert.equal((await listBackups(backupDir)).length, 2);

    // startBackupScheduler triggers an immediate check and stops cleanly.
    const schedArchive2 = path.join(rootTmp, 'sched-timer-archive');
    const schedBackup2 = path.join(rootTmp, 'sched-timer-backups');
    await writeFileEnsuringDir(path.join(schedArchive2, 'state.json'), '{}\n');
    await writeFileEnsuringDir(path.join(schedArchive2, 'memory', 'notes', 'sample.md'), '# Sample\n');
    await updateBackupSettings(schedArchive2, { enabled: true, folder: schedBackup2 });

    let schedulerRan = null;
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Scheduler did not fire immediate check')), 15_000);
      const handle = startBackupScheduler(schedArchive2, {
        intervalMs: 60 * 60 * 1000,
        onBackup: (res) => {
          schedulerRan = res;
          clearTimeout(timeout);
          handle.stop();
          resolve();
        },
        onError: (err) => {
          clearTimeout(timeout);
          handle.stop();
          reject(err);
        },
      });
    });
    assert.equal(schedulerRan?.ran, true);
    assert.equal((await listBackups(schedBackup2)).length, 1);
  });

  await check('a daily backup that cannot be made is kept as failed, and the folder is said to be gone', async () => {
    const archive = path.join(rootTmp, 'gone-archive'), disk = path.join(rootTmp, 'gone-disk'), folder = path.join(disk, 'kept');
    await writeFileEnsuringDir(path.join(archive, 'state.json'), '{}\n');
    await writeFileEnsuringDir(path.join(archive, 'memory', 'notes', 'sample.md'), '# Sample\n');
    await fs.writeFile(disk, 'not a folder');
    await updateBackupSettings(archive, { enabled: true, folder });
    let handle;
    const why = await new Promise((resolve) => { handle = startBackupScheduler(archive, { onError: resolve, onBackup: () => resolve(null) }); });
    try {
      assert.equal(why?.message, 'The folder is not there.');
      assert.equal(handle.failed?.error, 'The folder is not there.');
      assert.deepEqual(await listBackups(folder), []);
      assert.equal(await fs.readFile(disk, 'utf8'), 'not a folder');
    } finally {
      handle.stop();
    }
    // Every open window is told of it, with the time of the last one.
    const last = new Date(Date.now() - 5 * 864e5).toISOString();
    await updateBackupSettings(archive, { lastBackupAt: last });
    const heard = await new Promise((resolve, reject) => {
      const res = new EventEmitter();
      Object.assign(res, { writeHead() {}, setHeader() {}, flushHeaders() {}, end() {}, write(frame) { if (/^event: change/.test(frame)) resolve(JSON.parse(/^data: (.*)$/m.exec(frame)[1]).changes); return true; } });
      subscribeArchiveEvents(archive, new EventEmitter(), res);
      ensureBackupScheduler(archive);
      setTimeout(reject, 5000, new Error('nobody was told')).unref();
    }).finally(() => { stopBackupScheduler(archive); closeEventStreams(archive); });
    assert.deepEqual(heard, [{ kind: 'backup', action: 'failed', id: '', last }]);
  });

  await check('a backup folder that was renamed is not made anew, and what goes wrong is said plainly', async () => {
    const archive = path.join(rootTmp, 'renamed-archive'), folder = path.join(rootTmp, 'renamed-backups'), away = folder + ' of mine', tomorrow = new Date(Date.now() + 864e5);
    await writeFileEnsuringDir(path.join(archive, 'state.json'), '{}\n');
    await writeFileEnsuringDir(path.join(archive, 'memory', 'notes', 'sample.md'), '# Sample\n');
    await updateBackupSettings(archive, { enabled: true, folder });
    assert.equal((await runScheduledBackupIfDue(archive)).ran, true, 'the first one makes its folder');
    await fs.rename(folder, away);
    await assert.rejects(runScheduledBackupIfDue(archive, { now: tomorrow }), { statusCode: 409, message: 'The folder is not there.' });
    await assert.rejects(fs.stat(folder), { code: 'ENOENT' }, 'an empty folder of the old name hides that it is gone');
    await fs.writeFile(folder, 'a file of that name');
    await assert.rejects(runScheduledBackupIfDue(archive, { now: tomorrow }), { statusCode: 409, message: 'The folder is not there.' });
    await updateBackupSettings(archive, { folder: away });
    assert.equal((await runScheduledBackupIfDue(archive, { now: tomorrow })).ran, true, 'chosen under its new name it goes on');
    assert.equal((await listBackups(away)).length, 2);
    const at = path.join(away, 'one.zip'), fail = (code, p) => whyNotWritten(Object.assign(new Error(code + ': as the system says it'), { code, path: p }), at).message;
    assert.deepEqual([fail('ENOSPC'), fail('EACCES', at), fail('EACCES', path.join(archive, 'state.json'))], ['The disk is full.', 'Nothing can be written in the folder.', 'EACCES: as the system says it']);
    if (process.platform !== 'win32' && process.getuid?.() !== 0) {
      await fs.chmod(away, 0o555);
      try {
        await assert.rejects(createArchiveBackup(archive, { destDir: away, timestamped: true }), { statusCode: 403, message: 'Nothing can be written in the folder.' });
      } finally {
        await fs.chmod(away, 0o755);
      }
    }
  });

  await check('exFAT/FAT32 without hardlinks: restore falls back cleanly when fs.link throws ENOTSUP/EINVAL/EPERM/ENOSYS', async () => {
    const srcArch = path.join(rootTmp, 'exfat-src');
    const dstArch = path.join(rootTmp, 'exfat-dst');
    await writeFileEnsuringDir(path.join(srcArch, 'state.json'), '{"theme":"mordant"}\n');
    await writeFileEnsuringDir(path.join(srcArch, 'memory', 'yours', 'note.md'), 'from backup\n');
    const bk = await createArchiveBackup(srcArch);

    for (const code of ['ENOTSUP', 'EINVAL', 'EPERM', 'ENOSYS']) {
      await fs.rm(dstArch, { recursive: true, force: true });
      await writeFileEnsuringDir(path.join(dstArch, 'state.json'), '{"theme":"old"}\n');
      const fakeLink = async () => {
        const err = new Error(`Simulated ${code} on exFAT`);
        err.code = code;
        throw err;
      };
      const restored = await restoreArchiveBackup(dstArch, bk.buffer, { _linkFn: fakeLink });
      assert.equal(restored.ok, true);
      const stateAfter = await fs.readFile(path.join(dstArch, 'state.json'), 'utf8');
      assert.equal(stateAfter, '{"theme":"mordant"}\n');
    }
  });

  await check('rapid continuous file changes during backup still produce valid verified zips (memory and disk)', async () => {
    const liveArch = path.join(rootTmp, 'rapid-write-arch');
    const outDir = path.join(rootTmp, 'rapid-write-out');
    await writeFileEnsuringDir(path.join(liveArch, 'state.json'), '{"n":0}\n');
    await writeFileEnsuringDir(path.join(liveArch, 'memory', 'yours', 'journal.md'), 'Original prose.\n');

    let stop = false;
    let tick = 0;
    const hammer = (async () => {
      while (!stop) {
        tick++;
        await putState(liveArch, { key: 'tick', value: tick }).catch(() => {});
        await new Promise((r) => setTimeout(r, 5));
      }
    })();

    try {
      // On a fast machine four rounds can be over before the first write: go on until some fell in between.
      for (let i = 0; i < 4 || (tick < 4 && i < 400); i++) {
        const memBk = await createArchiveBackup(liveArch);
        const memInspect = await inspectBackup(memBk.buffer);
        assert.equal(memInspect.ok, true);

        const diskBk = await createArchiveBackup(liveArch, { destDir: outDir, timestamped: true });
        const diskInspect = await inspectBackup(diskBk.path);
        assert.equal(diskInspect.ok, true);
      }
    } finally {
      stop = true;
      await hammer;
    }
    assert.ok(tick >= 4, 'Expected concurrent state writes during backup');
  });

  await check('interrupted mid-step-4 rollback recovers cleanly without sweeping already-restored files into interrupted-restore', async () => {
    const origArch = path.join(rootTmp, 'mid-rollback-arch');
    const otherArch = path.join(rootTmp, 'mid-rollback-other');
    await writeFileEnsuringDir(path.join(origArch, 'books', 'w-orig', 'meta.json'), '{"id":"w-orig"}\n');
    await writeFileEnsuringDir(path.join(origArch, 'memory', 'yours', 'keep.md'), 'Keep this prose.\n');
    await writeFileEnsuringDir(path.join(origArch, 'state.json'), '{"place":"reader"}\n');

    await writeFileEnsuringDir(path.join(otherArch, 'state.json'), '{"place":"other"}\n');
    const otherBk = await createArchiveBackup(otherArch);

    let rolledCount = 0;
    await assert.rejects(
      () =>
        restoreArchiveBackup(origArch, otherBk.buffer, {
          _beforeFinalize: async () => {
            throw new Error('Simulated step-4 failure');
          },
          _onRollbackEntry: async () => {
            rolledCount++;
            if (rolledCount === 2) {
              // Simulate a crash/failure after the first entry has already been moved back to origArch
              throw new Error('Simulated mid-rollback failure');
            }
          },
        }),
      /could not roll back every file/i
    );

    const rec = await recoverInterruptedRestore(origArch);
    assert.equal(rec.recovered, true);
    assert.equal(rec.movedInterruptedTo, null, 'Already-rolled-back files must not be swept into interrupted-restore');
    assert.equal(await fs.readFile(path.join(origArch, 'books', 'w-orig', 'meta.json'), 'utf8'), '{"id":"w-orig"}\n');
    assert.equal(await fs.readFile(path.join(origArch, 'memory', 'yours', 'keep.md'), 'utf8'), 'Keep this prose.\n');
    assert.equal(await fs.readFile(path.join(origArch, 'state.json'), 'utf8'), '{"place":"reader"}\n');
  });

  await check('renaming a notes folder mid-backup triggers a fresh listing and never silently drops files', async () => {
    const renArch = path.join(rootTmp, 'rename-mid-backup-arch');
    const renOut = path.join(rootTmp, 'rename-mid-backup-out');
    const notesRoot = path.join(renArch, 'memory', 'notes');
    await fs.mkdir(path.join(notesRoot, 'aa'), { recursive: true });
    await fs.mkdir(path.join(notesRoot, 'zz-journal'), { recursive: true });
    await fs.mkdir(renOut, { recursive: true });

    for (let i = 0; i < 600; i++) {
      await fs.writeFile(path.join(notesRoot, 'aa', `n${i}.md`), 'x'.repeat(1500) + i);
    }
    for (let i = 0; i < 20; i++) {
      await fs.writeFile(path.join(notesRoot, 'zz-journal', `j${i}.md`), `my words ${i}\n`);
    }

    let renamed = false;
    const renameTask = (async () => {
      const deadline = Date.now() + 20_000;
      while (Date.now() < deadline) {
        const entries = await fs.readdir(renOut).catch(() => []);
        if (entries.some((n) => n.endsWith('.tmp'))) {
          await fs.rename(path.join(notesRoot, 'zz-journal'), path.join(notesRoot, 'zz-diary'));
          renamed = true;
          return;
        }
        await new Promise((r) => setTimeout(r, 2));
      }
    })();

    const bk = await createArchiveBackup(renArch, { destDir: renOut });
    await renameTask;

    const keptNotes = bk.manifest.files.filter((f) => /zz-(journal|diary)\//.test(f.path));
    assert.equal(keptNotes.length, 20, `Expected all 20 notes in backup (renamed=${renamed}), got ${keptNotes.length}`);
    const inspected = await inspectBackup(bk.path);
    assert.equal(inspected.ok, true);
  });

  await check('nothing is restored while another request is still writing', async () => {
    const { enterArchiveRequest, withExclusiveArchiveAccess } = await import('../server/archive-gate.mjs');
    const dir = path.join(rootTmp, 'gate');
    const leave = await enterArchiveRequest(dir);
    let ran = 0;
    // The gate's own timer does not hold the process open, as a server would.
    const open = setInterval(() => {}, 1000);
    await assert.rejects(withExclusiveArchiveAccess(dir, async () => { ran += 1; }, { drainTimeoutMs: 40 }), (err) => err.statusCode === 409);
    clearInterval(open);
    assert.equal(ran, 0);
    // Whoever waited behind it goes on, and once the write is over the restore runs.
    (await enterArchiveRequest(dir))();
    leave();
    await withExclusiveArchiveAccess(dir, async () => { ran += 1; });
    assert.equal(ran, 1);
  });

  await check('a note moved into a folder already listed, while the backup is being listed, is in the backup', async () => {
    const arch = path.join(rootTmp, 'moved-behind-arch');
    const notes = path.join(arch, 'memory', 'notes');
    await fs.mkdir(path.join(notes, 'aa'), { recursive: true });
    await fs.mkdir(path.join(notes, 'zz'), { recursive: true });
    await fs.writeFile(path.join(notes, 'aa', 'first.md'), 'one\n');
    await fs.writeFile(path.join(notes, 'zz', 'walk.md'), 'my words\n');
    const readdir = fs.readdir;
    let moved = false;
    // The move happens between the listing of the folder it goes to and that of the folder it leaves.
    fs.readdir = async (dir, ...rest) => {
      if (!moved && path.basename(String(dir)) === 'zz') {
        moved = true;
        await fs.rename(path.join(notes, 'zz', 'walk.md'), path.join(notes, 'aa', 'walk.md'));
      }
      return readdir.call(fs, dir, ...rest);
    };
    try {
      const made = await createArchiveBackup(arch, {});
      const kept = made.manifest.files.map((f) => f.path).filter((p) => p.startsWith('memory/notes/'));
      assert.ok(moved, 'the note was moved while listing');
      assert.deepEqual(kept, ['memory/notes/aa/first.md', 'memory/notes/aa/walk.md']);

      // Renamed only in its capitals after it was listed: it is one file, and the backup is still made.
      moved = false;
      fs.readdir = async (dir, ...rest) => {
        if (!moved && path.basename(String(dir)) === 'zz') {
          moved = true;
          await fs.rename(path.join(notes, 'aa', 'first.md'), path.join(notes, 'aa', 'First.md'));
        }
        return readdir.call(fs, dir, ...rest);
      };
      const again = await createArchiveBackup(arch, {});
      const names = again.manifest.files.map((f) => f.path.toLowerCase()).filter((p) => p.startsWith('memory/notes/'));
      assert.deepEqual(names, ['memory/notes/aa/first.md', 'memory/notes/aa/walk.md']);
    } finally {
      fs.readdir = readdir;
    }
  });

  await check('two notes, or two folders, whose names differ only in their capitals are both in a backup, and come back', async () => {
    const [from, to] = ['capitals', 'capitals-back'].map((n) => path.join(rootTmp, n)), rels = ['Case.md', 'case.md', 'CASE/One.md', 'Case/One.md'], at = (dir, rel) => path.join(dir, 'memory', 'notes', rel);
    await fs.mkdir(to, { recursive: true });
    for (const rel of rels) { await fs.mkdir(path.dirname(at(from, rel)), { recursive: true }); await fs.writeFile(at(from, rel), rel); }
    if ((await fs.readFile(at(from, 'Case.md'), 'utf8')) !== 'Case.md') return; // on this disk the two are one
    const zip = path.join(rootTmp, 'capitals.zip'), made = await createArchiveBackup(from, {}); await fs.writeFile(zip, made.buffer);
    assert.deepEqual(made.manifest.files.map((f) => f.path).filter((p) => p.startsWith('memory/notes/')).sort(), rels.map((r) => `memory/notes/${r}`).sort());
    await restoreArchiveBackup(to, zip); for (const rel of rels) assert.equal(await fs.readFile(at(to, rel), 'utf8'), rel);
    // A disk that takes the two for one, as a stick or a Windows share does: nothing is written over, and what is there stays.
    const lstat = fs.lstat, stat = fs.stat, access = fs.access, small = (p) => (String(p).includes('.staging-restore-') ? String(p).replace(/case(?=[^/]*(?:\/|$))/gi, 'Case') : p);
    Object.assign(fs, { lstat: (p, ...r) => lstat.call(fs, small(p), ...r), stat: (p, ...r) => stat.call(fs, small(p), ...r), access: (p, ...r) => access.call(fs, small(p), ...r) });
    try { await assert.rejects(restoreArchiveBackup(to, zip), /differ only in their capitals/); } finally { Object.assign(fs, { lstat, stat, access }); }
    for (const rel of rels) assert.equal(await fs.readFile(at(to, rel), 'utf8'), rel);
  });
} finally {
  await fs.rm(rootTmp, { recursive: true, force: true });
}

if (failed > 0) {
  console.log(`\nexport-backup: ${failed} failed`);
  process.exit(1);
}
console.log('\nexport-backup: all checks passed');
