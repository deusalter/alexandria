// Background worker thread for non-blocking cold archive indexing.
// Runs in SQLite WAL mode alongside the main HTTP server so indexing never stalls the event loop
// and commits per-chapter slices so an interrupted index resumes from where it stopped.
import { parentPort, workerData } from 'node:worker_threads';
import { ArchiveIndex } from './index-db.mjs';

let stopping = false;
let idx = null;

if (parentPort) {
  parentPort.on('message', (msg) => {
    if (msg && msg.type === 'stop') {
      stopping = true;
      if (idx) {
        try { idx.close({ skipCheckpoint: true }); } catch {}
      }
      try { parentPort.close(); } catch {}
    }
  });
  if (typeof parentPort.unref === 'function') parentPort.unref();
}

async function run() {
  const { archiveDir, dbPath, bookDirs } = workerData || {};
  if (!archiveDir || !dbPath || !Array.isArray(bookDirs)) {
    parentPort?.postMessage({ type: 'done', revision: 0 });
    return;
  }

  idx = new ArchiveIndex(archiveDir);
  idx.dbPath = dbPath;
  idx.open();
  idx._hasSyncedOnce = true;

  try {
    const existingFiles = new Map();
    for (const row of idx._stmts.allFiles.all()) {
      existingFiles.set(row.rel_path, row);
    }

    const totalWorks = bookDirs.length;
    const diskBookSet = new Set(bookDirs);
    let booksMutated = false;

    // Remove any works whose folders disappeared while stopped
    const removedDirs = [];
    for (const [rel, row] of workerData.notesOnly ? [] : existingFiles) {
      if (row.kind === 'book_meta' || row.kind === 'book_text') {
        const parts = rel.split('/');
        if (parts.length >= 2 && !diskBookSet.has(parts[1])) removedDirs.push(parts[1]);
      }
    }
    for (const dirName of [...new Set(removedDirs)]) {
      if (stopping || idx.closed || !idx.db) return;
      const res = idx._runTx(() => idx._deleteBookFromDb(dirName));
      if (res && res.removed > 0) {
        booksMutated = true;
        const rev = idx._bumpRevision();
        parentPort?.postMessage({
          type: 'progress',
          indexedWorks: 0,
          totalWorks,
          revision: rev,
          changes: res.changes,
          filesScanned: 1,
          filesUpdated: 0,
          filesRemoved: res.removed,
        });
      }
    }

    const stmtBookFiles = idx.db.prepare(
      'SELECT rel_path, mtime_ms, size, kind, entity_id FROM files WHERE rel_path >= ? AND rel_path < ?'
    );
    let indexedWorks = 0;
    for (let i = 0; i < bookDirs.length; i++) {
      if (stopping || idx.closed || !idx.db) return;
      const dirName = bookDirs[i];
      const prefix = `books/${dirName}/`;
      for (const row of stmtBookFiles.all(prefix, `${prefix}\uffff`)) {
        existingFiles.set(row.rel_path, row);
      }
      const prep = await idx._prepareBookChanges(dirName, existingFiles);
      if (stopping || idx.closed || !idx.db) return;
      if (prep.hasChanges) {
        const applied = await idx._applyPreparedBookSliced(prep);
        if (stopping || idx.closed || !idx.db) return;
        indexedWorks += 1;
        if (applied.updated > 0 || applied.removed > 0) {
          booksMutated = true;
          const rev = idx._bumpRevision();
          const workChanges = applied.changes.filter((c) => c.kind === 'work');
          const summaryChanges = workChanges.length > 0
            ? workChanges
            : [{ kind: 'work', action: 'updated', id: dirName, workId: dirName }];
          parentPort?.postMessage({
            type: 'progress',
            indexedWorks,
            totalWorks,
            revision: rev,
            changes: summaryChanges,
            filesScanned: prep.scanned,
            filesUpdated: applied.updated,
            filesRemoved: applied.removed,
          });
        }
        if (indexedWorks % 15 === 0) {
          try { idx.db.exec('PRAGMA wal_checkpoint(PASSIVE);'); } catch {}
        }
      } else {
        indexedWorks += 1;
      }
    }

    if (stopping || idx.closed || !idx.db) return;
    if (booksMutated) {
      idx._reconcileAnnotationsIfNeeded();
    }

    // Index linked notes under memory/notes/** in small slices
    const lnFiles = new Map();
    for (const row of idx._stmts.allFiles.all()) {
      if (row.kind === 'linked_note') lnFiles.set(row.rel_path, row);
    }
    let lastNotePostAt = 0;
    const lnRes = await idx._syncLinkedNotes(lnFiles, null, (read, total) => {
      if (!total) return;
      const now = Date.now();
      if (read === 0 || read >= total || now - lastNotePostAt >= 120) {
        lastNotePostAt = now;
        parentPort?.postMessage({ type: 'notes', read, total });
      }
    });
    if (stopping || idx.closed || !idx.db) return;
    if (lnRes.updated > 0 || lnRes.removed > 0) {
      const rev = idx._bumpRevision();
      parentPort?.postMessage({
        type: 'progress',
        indexedWorks,
        totalWorks,
        revision: rev,
        changes: lnRes.changes,
        filesScanned: lnRes.scanned,
        filesUpdated: lnRes.updated,
        filesRemoved: lnRes.removed,
      });
    }

    const finalRev = idx._bumpRevision();

    // Truncate WAL and run incremental vacuum off the main thread so the main HTTP event loop
    // does not stall when cold indexing finishes. Check `busy === 0` (retrying briefly if a
    // main-thread read was mid-statement) so the main thread only falls back if needed.
    let walTruncated = false;
    try {
      const ckptStmt = idx.db.prepare('PRAGMA wal_checkpoint(TRUNCATE)');
      for (let attempt = 0; attempt < 4; attempt++) {
        if (stopping || idx.closed || !idx.db) break;
        const row = ckptStmt.get();
        if (row && row.busy === 0 && row.log === row.checkpointed) {
          idx.db.exec('PRAGMA incremental_vacuum(2000);');
          const row2 = ckptStmt.get();
          if (row2 && row2.busy === 0 && row2.log === row2.checkpointed) {
            walTruncated = true;
            break;
          }
        }
        await new Promise((r) => setTimeout(r, 20));
      }
    } catch {}

    parentPort?.postMessage({ type: 'done', indexedWorks, totalWorks, revision: finalRev, walTruncated });
  } finally {
    try { idx.close({ skipCheckpoint: true }); } catch {}
    idx = null;
    try { parentPort?.close(); } catch {}
  }
}

run().catch((err) => {
  try {
    parentPort?.postMessage({ type: 'error', message: err && err.message ? err.message : String(err) });
  } catch {}
  try { idx?.close({ skipCheckpoint: true }); } catch {}
  try { parentPort?.close(); } catch {}
});
