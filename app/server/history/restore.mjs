import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  atomicWriteFile,
  atomicWriteJson,
  ensureDir,
  readJsonIfExists,
  safeResolve,
} from '../fs-atomic.mjs';
import { httpError } from '../http.mjs';
import { withExclusiveArchiveAccess } from '../archive-gate.mjs';
import { getActiveArchiveIndex, notifyArchiveChanged } from '../archive.mjs';
import { syncNoteIndex } from '../notes/index-db.mjs';
import {
  HISTORY_DIR_NAME,
  assertValidSnapshotId,
  captureArchiveSnapshotUnlocked,
  collectTrackedArchiveFiles,
  getMachineHistoryTag,
  readHistoryObject,
  withHistoryLock,
} from './engine.mjs';

export const HISTORY_RESTORE_JOURNAL_REL = '.trash/.history-restore-in-progress.json';
export const HISTORY_RESTORE_REPORT_REL = '.alexandria/last-history-restore.json';
const HISTORY_RESTORES_SUBDIR = 'restores';

function normalizePosix(relPath) {
  return String(relPath || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '').normalize('NFC');
}

/**
 * Choices and running logs, not pages: going back to a day leaves them as they are now. An old
 * privacy/ would show agents what was made private since, an old schedule could set them to work
 * again, and a log of what was sent must not lose its last lines.
 */
function staysAsItIs(rel) {
  const low = rel.toLowerCase();
  return (
    low === 'state.json' ||
    low.startsWith('privacy/') ||
    low === 'discoveries/settings.json' ||
    low === 'discoveries/usage.jsonl'
  );
}

function sha256Buf(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function formatStamp(nowMs = Date.now()) {
  return new Date(nowMs)
    .toISOString()
    .replace(/\.\d{3}Z$/, 'Z')
    .replace(/:/g, '-');
}

async function safeStat(filePath) {
  try {
    return await fs.stat(filePath);
  } catch {
    return null;
  }
}

async function safeReadBuf(filePath) {
  try {
    return await fs.readFile(filePath);
  } catch (err) {
    if (err && err.code === 'ENOENT') return null;
    throw err;
  }
}

async function safeReadDir(dirPath) {
  try {
    return await fs.readdir(dirPath, { withFileTypes: true });
  } catch (err) {
    if (err && (err.code === 'ENOENT' || err.code === 'ENOTDIR')) return [];
    throw err;
  }
}

function journalPath(archiveDir) {
  return safeResolve(archiveDir, '.trash', '.history-restore-in-progress.json');
}

function reportPath(archiveDir) {
  return safeResolve(archiveDir, '.alexandria', 'last-history-restore.json');
}

async function writeRestoreReport(archiveDir, report) {
  try {
    const abs = reportPath(archiveDir);
    await ensureDir(path.dirname(abs));
    await atomicWriteJson(abs, report);
  } catch {
    // Non-fatal if .alexandria is read-only.
  }
}

async function refreshLiveIndexes(archiveDir) {
  const idx = getActiveArchiveIndex(archiveDir);
  if (idx && !idx.closed) {
    await idx.sync({ force: true }).catch(() => {});
  }
  await syncNoteIndex(archiveDir).catch(() => {});
}

/**
 * Restore the whole archive back to a captured day/checkpoint safely.
 *
 * Sync & durability guarantees:
 * - Verifies every historical object's SHA-256 BEFORE touching any live file.
 * - Never deletes or renames top-level archive directories (`memory/`, `manuscripts/`, `notes/`, `books/`),
 *   and never touches files whose bytes already match the target day — so file sync tools never see
 *   a mass deletion on another computer.
 * - Keeps files created *after* the target day by default (`keepNewerFiles: true`) so another synced
 *   computer's newer work is never wiped. Passing `keepNewerFiles: false` preserves newer files into
 *   `.trash/pre-history-restore-<stamp>/` file-by-file instead of deleting directories.
 * - Leaves settings, privacy choices and logs as they are now (`staysAsItIs`).
 * - Persists a recovery journal (`.trash/.history-restore-in-progress.json`) across `staging` ->
 *   `swapping` -> `committed`. If the process crashes halfway through, the next startup automatically
 *   ends cleanly in either the exact `old` state (rollback) or the exact `new` state (finish cleanup)
 *   and reports which via `GET /api/history/restore-status`. A write that fails without a crash
 *   (a file another program holds) is rolled back at once.
 * - The checkpoint made before the restore remembers which files the restore brought back
 *   (`addedByRestore`). Restoring that checkpoint is the undo: it moves those files to `.trash/` again,
 *   also with `keepNewerFiles`, unless they were changed since.
 */
export async function restoreArchiveToDay(
  archiveDir,
  snapshotId,
  {
    keepNewerFiles = true,
    createCheckpoint = true,
    _faultAfter = null,
  } = {}
) {
  const base = path.resolve(archiveDir);
  assertValidSnapshotId(snapshotId);

  return withExclusiveArchiveAccess(base, () =>
    withHistoryLock(base, async () => {
      // Refuse a new restore if an interrupted one still needs recovery first.
      const existingJournal = await readJsonIfExists(journalPath(base), null);
      if (existingJournal && existingJournal.phase) {
        throw httpError(
          409,
          'An earlier whole-archive restore was interrupted. Recover it before starting another.'
        );
      }

      const daysDir = safeResolve(base, HISTORY_DIR_NAME, 'days');
      const record = await readJsonIfExists(safeResolve(daysDir, `${snapshotId}.json`), null);
      if (!record || !Array.isArray(record.files)) {
        throw httpError(404, 'That day snapshot was not found.');
      }

      // 1. Verify every required object blob BEFORE touching any live file.
      //    Only the bytes that differ from the live file are kept in memory.
      const warnings = [];
      const toRestore = [];
      let unchangedFiles = 0;
      const snapshotPathSet = new Set();

      for (const f of record.files) {
        if (!f || typeof f.path !== 'string') continue;
        const rel = normalizePosix(f.path);
        snapshotPathSet.add(rel);
        if (staysAsItIs(rel)) continue;
        if (f.referenceOnly || !f.obj) {
          // Book source binaries (EPUB/PDF) are never copied into history/objects/.
          const liveAbs = safeResolve(base, ...rel.split('/'));
          const liveSt = await safeStat(liveAbs);
          if (!liveSt || !liveSt.isFile()) {
            warnings.push(`Book source "${rel}" is recorded by hash only and is not currently on disk.`);
          }
          continue;
        }
        const buf = await readHistoryObject(base, f.obj, f.sha256);
        if (!buf) {
          throw httpError(
            409,
            `Cannot restore day "${snapshotId}": historical content for "${rel}" is missing or damaged.`
          );
        }
        const curBuf = await safeReadBuf(safeResolve(base, ...rel.split('/')));
        if (curBuf && curBuf.equals(buf)) {
          unchangedFiles += 1;
          continue;
        }
        toRestore.push({ path: rel, existedBefore: Boolean(curBuf), buf });
      }

      // 2. Files that came after that day.
      const currentTracked = await collectTrackedArchiveFiles(base);
      const newerFiles = [];
      for (const item of currentTracked) {
        if (item.referenceOnly || staysAsItIs(item.path)) continue;
        if (!snapshotPathSet.has(item.path)) {
          newerFiles.push(item.path);
        }
      }

      let toRemove = newerFiles;
      if (keepNewerFiles) {
        const broughtBack = new Map(
          (Array.isArray(record.addedByRestore) ? record.addedByRestore : [])
            .filter((x) => x && typeof x.path === 'string')
            .map((x) => [normalizePosix(x.path), x.sha256])
        );
        toRemove = [];
        for (const rel of newerFiles) {
          if (!broughtBack.has(rel)) continue;
          const curBuf = await safeReadBuf(safeResolve(base, ...rel.split('/')));
          if (curBuf && sha256Buf(curBuf) === broughtBack.get(rel)) toRemove.push(rel);
        }
      }
      const keptNewerFiles = newerFiles.length - toRemove.length;

      if (toRestore.length === 0 && toRemove.length === 0) {
        return {
          ok: true,
          interrupted: false,
          recovered: false,
          endedIn: 'new',
          snapshotId,
          day: record.day,
          at: new Date().toISOString(),
          checkpointId: null,
          keepNewerFiles: Boolean(keepNewerFiles),
          restoredFiles: 0,
          unchangedFiles,
          keptNewerFiles,
          removedFiles: 0,
          preservedAt: null,
          warnings,
        };
      }

      // 3. Create pre-restore checkpoint ONLY after all objects verified and only if live files will change.
      let checkpointId = null;
      if (createCheckpoint) {
        const cp = await captureArchiveSnapshotUnlocked(base, {
          name: `Before restoring archive to ${record.day}`,
          checkpoint: true,
          prune: false,
        });
        checkpointId = cp.id;
        const added = toRestore.filter((x) => !x.existedBefore).map((x) => ({ path: x.path, sha256: sha256Buf(x.buf) }));
        if (added.length > 0) {
          const cpPath = safeResolve(daysDir, `${checkpointId}.json`);
          const cpRecord = await readJsonIfExists(cpPath, null);
          await atomicWriteJson(cpPath, { ...cpRecord, addedByRestore: added });
        }
      }

      // 4. Stage all target bytes and persist the recovery journal (`phase: 'staging'`).
      const nowMs = Date.now();
      const stamp = formatStamp(nowMs);
      const rand = crypto.randomBytes(4).toString('hex');
      const stagingRel = `.trash/.staging-history-restore-${stamp}-${rand}`;
      const preservedRel = `.trash/pre-history-restore-${stamp}-${rand}`;
      const stagingAbs = safeResolve(base, ...stagingRel.split('/'));
      const preservedAbs = safeResolve(base, ...preservedRel.split('/'));

      await ensureDir(stagingAbs);
      await ensureDir(preservedAbs);

      const restorePlan = [];
      for (const item of toRestore) {
        const stagedAbs = safeResolve(stagingAbs, ...item.path.split('/'));
        await ensureDir(path.dirname(stagedAbs));
        await atomicWriteFile(stagedAbs, item.buf);
        restorePlan.push({
          path: item.path,
          existedBefore: item.existedBefore,
          stagedRel: `${stagingRel}/${item.path}`,
          backupRel: item.existedBefore ? `${preservedRel}/${item.path}` : null,
        });
      }

      const removePlan = toRemove.map((rel) => ({
        path: rel,
        backupRel: `${preservedRel}/${rel}`,
      }));

      const journal = {
        format: 'alexandria-history-restore-journal',
        version: 1,
        phase: 'staging',
        snapshotId,
        day: record.day,
        startedAt: new Date(nowMs).toISOString(),
        checkpointId,
        keepNewerFiles: Boolean(keepNewerFiles),
        stagingRel,
        preservedRel,
        toRestore: restorePlan,
        toRemove: removePlan,
      };
      await atomicWriteJson(journalPath(base), journal);

      if (_faultAfter === 'staging') {
        const err = new Error('Simulated crash after staging phase.');
        err.code = 'SIMULATED_CRASH';
        throw err;
      }

      try {
        // 5. Preserve all overwritten / removed current files into `.trash/pre-history-restore-.../`
        //    BEFORE changing a single live file, then advance journal to `swapping`.
        for (const item of restorePlan) {
          if (!item.existedBefore || !item.backupRel) continue;
          const liveAbs = safeResolve(base, ...item.path.split('/'));
          const curBuf = await safeReadBuf(liveAbs);
          if (curBuf) {
            const bakAbs = safeResolve(base, ...item.backupRel.split('/'));
            await ensureDir(path.dirname(bakAbs));
            await atomicWriteFile(bakAbs, curBuf);
          }
        }
        for (const item of removePlan) {
          const liveAbs = safeResolve(base, ...item.path.split('/'));
          const curBuf = await safeReadBuf(liveAbs);
          if (curBuf) {
            const bakAbs = safeResolve(base, ...item.backupRel.split('/'));
            await ensureDir(path.dirname(bakAbs));
            await atomicWriteFile(bakAbs, curBuf);
          }
        }

        journal.phase = 'swapping';
        await atomicWriteJson(journalPath(base), journal);

        // 6. Atomically write each differing/missing file in place (never deleting directories!).
        const faultMidIdx =
          _faultAfter === 'mid-swap' ? Math.max(0, Math.floor(restorePlan.length / 2) - 1) : -1;

        for (let i = 0; i < restorePlan.length; i++) {
          const item = restorePlan[i];
          const stagedAbs = safeResolve(base, ...item.stagedRel.split('/'));
          const liveAbs = safeResolve(base, ...item.path.split('/'));
          const bytes = await fs.readFile(stagedAbs);
          await ensureDir(path.dirname(liveAbs));
          await atomicWriteFile(liveAbs, bytes);

          if (faultMidIdx !== -1 && i === faultMidIdx) {
            const err = new Error('Simulated crash halfway through restore swap.');
            err.code = 'SIMULATED_CRASH';
            throw err;
          }
        }

        for (const item of removePlan) {
          const liveAbs = safeResolve(base, ...item.path.split('/'));
          await fs.unlink(liveAbs).catch(() => {});
        }

        // 7. Mark committed BEFORE cleaning up staging/journal.
        journal.finishedAt = new Date().toISOString();
        await atomicWriteJson(journalPath(base), { ...journal, phase: 'committed' });
      } catch (err) {
        if (err && err.code === 'SIMULATED_CRASH') throw err;
        // Not a crash: put back what was already written now, instead of at the next start.
        await finishInterruptedRestore(base, journal);
        throw err;
      }
      const finishedAt = journal.finishedAt;

      const tag = await getMachineHistoryTag(base);
      const restoreRecordId = `${stamp}-${tag}`;
      const restoresDir = safeResolve(base, HISTORY_DIR_NAME, HISTORY_RESTORES_SUBDIR);
      await ensureDir(restoresDir);
      await atomicWriteJson(safeResolve(restoresDir, `${restoreRecordId}.json`), {
        format: 'alexandria-history-restore-record',
        version: 1,
        id: restoreRecordId,
        snapshotId,
        day: record.day,
        at: finishedAt,
        machineTag: tag,
        keepNewerFiles: Boolean(keepNewerFiles),
        restoredFiles: restorePlan.length,
        unchangedFiles,
        keptNewerFiles,
        removedFiles: removePlan.length,
        preservedAt: preservedRel,
      });

      const report = {
        ok: true,
        interrupted: false,
        recovered: false,
        endedIn: 'new',
        snapshotId,
        day: record.day,
        at: finishedAt,
        checkpointId,
        keepNewerFiles: Boolean(keepNewerFiles),
        restoredFiles: restorePlan.length,
        unchangedFiles,
        keptNewerFiles,
        removedFiles: removePlan.length,
        preservedAt: preservedRel,
        warnings,
      };
      await writeRestoreReport(base, report);

      if (_faultAfter === 'committed') {
        const err = new Error('Simulated crash after commit before cleanup.');
        err.code = 'SIMULATED_CRASH';
        throw err;
      }

      // 8. Clean up staging & journal, refresh live indexes, and notify SSE.
      await fs.rm(stagingAbs, { recursive: true, force: true }).catch(() => {});
      await fs.unlink(journalPath(base)).catch(() => {});

      await refreshLiveIndexes(base);
      notifyArchiveChanged(base, {
        changes: [
          {
            kind: 'history',
            action: 'restored-archive',
            snapshotId,
            day: record.day,
            restoredFiles: restorePlan.length,
          },
        ],
      });

      return report;
    })
  );
}

export async function restoreArchiveToDaySafe(
  archiveDir,
  snapshotId,
  { keepNewerFiles = true, createCheckpoint = true, _faultAfter = null } = {}
) {
  return restoreArchiveToDay(archiveDir, snapshotId, {
    keepNewerFiles,
    createCheckpoint,
    _faultAfter,
  });
}

/**
 * Detect and recover an interrupted whole-archive restore on startup (or via `POST /api/history/recover`).
 * Deterministically leaves the archive in either the exact `old` state (`staging` or `swapping`)
 * or the exact `new` state (`committed`), and records which state it ended in.
 */
export async function recoverInterruptedHistoryRestore(archiveDir) {
  const base = path.resolve(archiveDir);
  const jPath = journalPath(base);
  const journal = await readJsonIfExists(jPath, null);
  if (!journal || typeof journal !== 'object' || !journal.phase) {
    const lastReport = await readJsonIfExists(reportPath(base), null);
    return {
      interrupted: false,
      recovered: false,
      endedIn: lastReport ? lastReport.endedIn : null,
      lastReport,
    };
  }

  return withExclusiveArchiveAccess(base, () =>
    withHistoryLock(base, async () => {
      const current = await readJsonIfExists(jPath, null);
      if (!current || !current.phase) {
        const lastReport = await readJsonIfExists(reportPath(base), null);
        return { interrupted: false, recovered: false, endedIn: lastReport ? lastReport.endedIn : null, lastReport };
      }

      return finishInterruptedRestore(base, current);
    })
  );
}

/** End an unfinished restore in the old or the new state. The caller holds the archive and the history lock. */
async function finishInterruptedRestore(base, current) {
  const jPath = journalPath(base);
  const recoveredAt = new Date().toISOString();
  const stagingAbs = current.stagingRel ? safeResolve(base, ...current.stagingRel.split('/')) : null;

  if (current.phase === 'staging') {
    if (stagingAbs) await fs.rm(stagingAbs, { recursive: true, force: true }).catch(() => {});
    await fs.unlink(jPath).catch(() => {});
    const report = {
      ok: true,
      interrupted: true,
      recovered: true,
      endedIn: 'old',
      phaseAtCrash: 'staging',
      snapshotId: current.snapshotId,
      day: current.day,
      at: recoveredAt,
      preservedAt: current.preservedRel || null,
      message: 'A whole-archive restore stopped before changing any live files; your archive is in its previous state.',
    };
    await writeRestoreReport(base, report);
    return report;
  }

  if (current.phase === 'swapping') {
    const restoreList = Array.isArray(current.toRestore) ? current.toRestore : [];
    const removeList = Array.isArray(current.toRemove) ? current.toRemove : [];

    // Roll back every file in `toRestore` to its exact pre-restore state.
    // A file that does not hold what the restore wrote was not reached yet, or was changed
    // since by another program: leave it.
    for (const item of restoreList) {
      const liveAbs = safeResolve(base, ...normalizePosix(item.path).split('/'));
      const [liveBuf, stagedBuf] = [
        await safeReadBuf(liveAbs),
        await safeReadBuf(safeResolve(base, ...normalizePosix(item.stagedRel).split('/'))),
      ];
      if (liveBuf && (!stagedBuf || !liveBuf.equals(stagedBuf))) continue;
      if (item.existedBefore && item.backupRel) {
        const bakAbs = safeResolve(base, ...normalizePosix(item.backupRel).split('/'));
        const bakBuf = await safeReadBuf(bakAbs);
        if (bakBuf) {
          await ensureDir(path.dirname(liveAbs));
          await atomicWriteFile(liveAbs, bakBuf);
        }
      } else {
        await fs.unlink(liveAbs).catch(() => {});
      }
    }

    // Restore any files from `toRemove` that were already unlinked.
    for (const item of removeList) {
      if (!item.backupRel) continue;
      const liveAbs = safeResolve(base, ...normalizePosix(item.path).split('/'));
      const bakAbs = safeResolve(base, ...normalizePosix(item.backupRel).split('/'));
      const bakBuf = await safeReadBuf(bakAbs);
      if (bakBuf && !(await safeStat(liveAbs))) {
        await ensureDir(path.dirname(liveAbs));
        await atomicWriteFile(liveAbs, bakBuf);
      }
    }

    if (stagingAbs) await fs.rm(stagingAbs, { recursive: true, force: true }).catch(() => {});
    await fs.unlink(jPath).catch(() => {});
    await refreshLiveIndexes(base);

    const report = {
      ok: true,
      interrupted: true,
      recovered: true,
      endedIn: 'old',
      phaseAtCrash: 'swapping',
      snapshotId: current.snapshotId,
      day: current.day,
      at: recoveredAt,
      preservedAt: current.preservedRel || null,
      message: 'A whole-archive restore stopped halfway through and was rolled back cleanly to the previous state.',
    };
    await writeRestoreReport(base, report);
    return report;
  }

  // phase === 'committed' (all files were already written; finish cleanup in the new state).
  if (stagingAbs) await fs.rm(stagingAbs, { recursive: true, force: true }).catch(() => {});
  await fs.unlink(jPath).catch(() => {});
  await refreshLiveIndexes(base);

  const prior = (await readJsonIfExists(reportPath(base), null)) || {};
  const report = {
    ...prior,
    ok: true,
    interrupted: true,
    recovered: true,
    endedIn: 'new',
    phaseAtCrash: 'committed',
    snapshotId: current.snapshotId,
    day: current.day,
    at: recoveredAt,
    preservedAt: current.preservedRel || prior.preservedAt || null,
    message: 'A whole-archive restore finished writing all files before stopping; cleanup completed in the restored state.',
  };
  await writeRestoreReport(base, report);
  return report;
}

/**
 * Read current restore status: whether a restore is pending recovery, the last restore/recovery report
 * (including `endedIn: 'old' | 'new'`), and recent synced restore records.
 */
export async function getHistoryRestoreStatus(archiveDir) {
  const base = path.resolve(archiveDir);
  const pendingJournal = await readJsonIfExists(journalPath(base), null);
  const lastReport = await readJsonIfExists(reportPath(base), null);

  const restoresDir = safeResolve(base, HISTORY_DIR_NAME, HISTORY_RESTORES_SUBDIR);
  const entries = await safeReadDir(restoresDir);
  const recentRestores = [];
  for (const e of entries) {
    if (!e.isFile() || !e.name.endsWith('.json') || e.name.startsWith('.')) continue;
    try {
      const rec = await readJsonIfExists(safeResolve(restoresDir, e.name), null);
      if (rec && rec.format === 'alexandria-history-restore-record') recentRestores.push(rec);
    } catch {}
  }
  recentRestores.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));

  return {
    pendingRecovery: Boolean(pendingJournal && pendingJournal.phase),
    pendingPhase: pendingJournal?.phase || null,
    lastReport,
    recentRestores: recentRestores.slice(0, 20),
  };
}
