import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  areSameFile,
  atomicWriteFile,
  atomicWriteJson,
  ensureDir,
  readJsonIfExists,
  renameWithRetry,
  safeResolve,
} from '../fs-atomic.mjs';
import { httpError } from '../http.mjs';
import { withExclusiveArchiveAccess } from '../archive-gate.mjs';
import { getActiveArchiveIndex, notifyArchiveChanged } from '../archive.mjs';
import { syncNoteIndex } from '../notes/index-db.mjs';
import { pruneObsidianManifestPaths } from '../notes/obsidian-scan.mjs';
import {
  HISTORY_DIR_NAME,
  assertValidSnapshotId,
  captureArchiveSnapshotUnlocked,
  collectTrackedArchiveFiles,
  eachAtOnce,
  getMachineHistoryTag,
  readDay,
  readHistoryObject,
  sha256FileStreaming,
  withHistoryLock,
} from './engine.mjs';
import { chaptersLeftOver, closeAsThatDay, draftsRenumbered, closeChaptersBack, forgetRestoreRules, keepChaptersOpen, keepNotesPrivate, notesToKeepPrivate, openAgain } from './restore-privacy.mjs';
import { closeDrafts, numbersChanged, openDrafts } from '../notes/privacy.mjs';
import { keepPrivateBack } from '../memory/privacy.mjs';
import { nameOfCopyBefore } from './page-names.mjs';
import { bringingBack } from '../sync/removed.mjs';
import { asPutBack } from '../manuscripts/paths.mjs';

const JOURNAL_RE = /^\.history-restore-in-progress-[0-9a-f]{12}\.json$/;
export const HISTORY_RESTORE_REPORT_REL = '.alexandria/last-history-restore.json';
const HISTORY_RESTORES_SUBDIR = 'restores';
const LARGE_FILE_BYTES = 16 * 1024 * 1024;

function normalizePosix(relPath) {
  return String(relPath || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '').normalize('NFC');
}

function rawPosix(relPath) {
  return String(relPath || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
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

/**
 * What a draft's manuscript.json says apart from the counts and times that every saved chapter changes;
 * null for other files.
 */
function draftShape(rel, buf) {
  if (!buf || !/^manuscripts\/[^/]+\/manuscript\.json$/i.test(rel)) return null;
  const kept = (key, value) => (['words', 'rev', 'status', 'lastEdited', 'updated', 'nextN'].includes(key) ? undefined : value);
  try {
    return sha256Buf(JSON.stringify(JSON.parse(buf.toString('utf8')), kept));
  } catch {
    return null;
  }
}

const draftOf = (rel) => /^manuscripts\/([^/]+)\//.exec(rel)?.[1] || null;

/**
 * Drafts an undo leaves whole. A draft's manuscript.json names the file of every chapter, so the two go
 * back together: not when you changed the titles or the order since, and not when you wrote in a chapter
 * whose file the older manuscript.json does not name. Your new words would drop out of the draft.
 */
async function draftsToLeaveWhole(base, record, leftFiles) {
  const whole = new Set();
  for (const draft of new Set(leftFiles.map(draftOf).filter(Boolean))) {
    const names = `manuscripts/${draft}/manuscript.json`;
    const f = record.files.find((x) => x && normalizePosix(x.path) === names);
    let chapters = [];
    try {
      chapters = JSON.parse((await readHistoryObject(base, f.obj, f.sha256)).toString('utf8')).chapters;
    } catch {
      // There was no such draft, or it cannot be read: then no chapter of it is named.
    }
    const named = new Set((Array.isArray(chapters) ? chapters : []).map((c) => `manuscripts/${draft}/${c?.file}`));
    if (leftFiles.some((rel) => draftOf(rel) === draft && !named.has(rel))) whole.add(draft);
  }
  return whole;
}

function formatStamp(nowMs = Date.now()) {
  return new Date(nowMs).toISOString().replace(/[:.]/g, '-'); // to the thousandth: what is written back comes after it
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

/**
 * The journal of a restore this computer began. `.trash/` may travel to your other computers, so its name
 * says whose it is: only the computer that began a restore ends it.
 */
export async function historyRestoreJournalPath(archiveDir) {
  const whose = sha256Buf(`${os.hostname()}\n${await getMachineHistoryTag(archiveDir)}`).slice(0, 12);
  return safeResolve(archiveDir, '.trash', `.history-restore-in-progress-${whose}.json`);
}

/** Restores begun on another computer and not ended yet, as far as this one has heard. */
async function restoresElsewhere(archiveDir, ownPath) {
  const trash = safeResolve(archiveDir, '.trash');
  const found = [];
  for (const e of await safeReadDir(trash)) {
    if (!e.isFile() || !JOURNAL_RE.test(e.name) || e.name === path.basename(ownPath)) continue;
    const abs = safeResolve(trash, e.name);
    const journal = await readJsonIfExists(abs, null).catch(() => null);
    if (journal && journal.phase) found.push({ abs, journal });
  }
  return found;
}

const changedSince = Symbol('changed since');

/** A last look before a file is replaced or taken away: throws `changedSince` if it is no longer `expectedSha`. */
async function safeSha256File(absPath) {
  let st;
  try {
    st = await fs.stat(absPath);
  } catch (err) {
    if (err && err.code === 'ENOENT') return null;
    throw err;
  }
  if (!st.isFile()) return null;
  if (st.size > LARGE_FILE_BYTES) return sha256FileStreaming(absPath);
  const buf = await safeReadBuf(absPath);
  return buf ? sha256Buf(buf) : null;
}

async function mustStillBe(abs, expectedSha) {
  const curSha = await safeSha256File(abs);
  if (curSha === expectedSha) return;
  throw Object.assign(new Error('This file was changed by another program.'), { [changedSince]: true });
}

/** Write `buf` unless the file changed; false if it did, and then it is left as it is. */
async function replaceIfStill(abs, buf, expectedSha) {
  let changed = false;
  const beforeRename = () =>
    mustStillBe(abs, expectedSha).catch((err) => {
      changed = Boolean(err[changedSince]);
      throw err;
    });
  try {
    await atomicWriteFile(abs, buf, 'utf8', { beforeRename });
    return true;
  } catch (err) {
    if (changed) return false;
    throw err;
  }
}

/** Move the file to `toAbs` unless it changed; false if it did, and then it is left where it is. */
async function takeAwayIfStill(abs, toAbs, expectedSha) {
  await ensureDir(path.dirname(toAbs));
  let changed = false;
  const beforeRename = () =>
    mustStillBe(abs, expectedSha).catch((err) => {
      changed = Boolean(err[changedSince]);
      throw err;
    });
  try {
    await renameWithRetry(abs, toAbs, { beforeRename });
    return true;
  } catch (err) {
    if (changed) return false;
    throw err;
  }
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
 * - Leaves settings, privacy choices and logs as they are now (`staysAsItIs`). Notes that would become
 *   open to agents again under an old name are kept private first (`madePrivate`).
 * - Looks at every file again just before replacing or removing it. One that another program changed
 *   meanwhile keeps its newer words (`changedMeanwhile`).
 * - A book you deleted since stays in the trash (`booksNotBroughtBack`): only its title is in the copies,
 *   and an empty book in its place would keep the real one from coming back to its margin notes.
 * - Persists a recovery journal (`historyRestoreJournalPath`) across `staging` ->
 *   `swapping` -> `committed`. If the process crashes halfway through, the next startup automatically
 *   ends cleanly in either the exact `old` state (rollback) or the exact `new` state (finish cleanup)
 *   and reports which via `GET /api/history/restore-status`. A write that fails without a crash
 *   (a file another program holds) is rolled back at once. If a file cannot be put back, the journal
 *   stays and the report says which.
 * - The checkpoint made before the restore remembers which files the restore brought back
 *   (`addedByRestore`). Restoring that checkpoint is the undo: it moves those files to `.trash/` again,
 *   also with `keepNewerFiles`, unless they were changed since. With `undo` it takes back only what that
 *   restore did (`changedByRestore`): a file you changed or deleted since stays as it is (`leftFiles`).
 */
export async function restoreArchiveToDay(
  archiveDir,
  snapshotId,
  {
    keepNewerFiles = true,
    createCheckpoint = true,
    undo = false,
    _faultAfter = null,
    _beforeWrite = null,
  } = {}
) {
  const base = path.resolve(archiveDir);
  assertValidSnapshotId(snapshotId);
  if (undo) keepNewerFiles = true;

  const done = await withExclusiveArchiveAccess(base, () =>
    withHistoryLock(base, async () => {
      // Refuse a new restore if an interrupted one still needs recovery first.
      const jPath = await historyRestoreJournalPath(base);
      let existingJournal = await readJsonIfExists(jPath, null);
      if (existingJournal?.phase === 'committed') {
        // All its pages are in place: only the tidying was left.
        await finishInterruptedRestore(base, existingJournal, jPath).catch(() => {});
        existingJournal = await readJsonIfExists(jPath, null);
      }
      if (existingJournal && existingJournal.phase) {
        throw httpError(
          409,
          'An earlier whole-archive restore was interrupted. Recover it before starting another.'
        );
      }

      if ((await restoresElsewhere(base, jPath)).length > 0) {
        throw httpError(409, 'Another computer is still going back to a day. Open Alexandria there first.');
      }

      const daysDir = safeResolve(base, HISTORY_DIR_NAME, 'days');
      const record = await readDay(base, snapshotId);
      if (!record) {
        throw httpError(404, 'That day snapshot was not found.');
      }
      if (undo && !Array.isArray(record.changedByRestore)) {
        throw httpError(409, 'No restore was made from this point, so there is nothing to undo.');
      }
      const byThatRestore = new Map((undo ? record.changedByRestore : []).map((x) => [normalizePosix(x?.path), x]));
      const leftFiles = [];

      // 1. Verify every required object blob BEFORE touching any live file.
      //    Only the bytes that differ from the live file are kept in memory.
      const warnings = [];
      const currentTracked = await collectTrackedArchiveFiles(base);
      const diskByNfc = new Map();
      for (const item of currentTracked) {
        if (!diskByNfc.has(item.path)) diskByNfc.set(item.path, []);
        diskByNfc.get(item.path).push(item);
      }
      const matchedDiskPaths = new Set();

      const resolveLiveOnDisk = async (nfcRel) => {
        const nfcAbs = safeResolve(base, ...nfcRel.split('/'));
        const st = await safeStat(nfcAbs);
        if (st && st.isFile()) return { diskPath: nfcRel, abs: nfcAbs, st };
        const candidates = diskByNfc.get(nfcRel) || [];
        const match = candidates.find((c) => (c.diskPath || c.path) !== nfcRel);
        if (match) {
          const mst = await safeStat(match.abs);
          if (mst && mst.isFile()) return { diskPath: match.diskPath || match.path, abs: match.abs, st: mst };
        }
        return { diskPath: nfcRel, abs: nfcAbs, st: null };
      };

      const notKept = [];
      const toRestore = [];
      let unchangedFiles = 0;
      const snapshotPathSet = new Set();

      const deletedBooks = new Map();
      for (const f of record.files) {
        const book = f && typeof f.path === 'string' && /^books\/([^/]+)\/meta\.json$/i.exec(normalizePosix(f.path));
        if (!book || deletedBooks.has(book[1])) continue;
        if ((await safeReadDir(safeResolve(base, 'books', book[1]))).length > 0) continue;
        let title = book[1];
        try {
          title = JSON.parse((await readHistoryObject(base, f.obj, f.sha256)).toString('utf8')).title || title;
        } catch {}
        deletedBooks.set(book[1], { id: book[1], title });
      }
      const booksNotBroughtBack = [...deletedBooks.values()];

      await eachAtOnce(record.files, async (f) => {
        if (!f || typeof f.path !== 'string') return;
        const rel = normalizePosix(f.path);
        snapshotPathSet.add(rel);
        if (staysAsItIs(rel)) return;
        if (rel.startsWith('books/') && deletedBooks.has(rel.split('/')[1])) return;
        if (f.referenceOnly || !f.obj) {
          // The file of a book is never copied into history/objects/, and a large file may have made way for days of words.
          const live = await resolveLiveOnDisk(rel);
          const liveAbs = live.abs;
          const liveSt = live.st;
          if (liveSt) matchedDiskPaths.add(live.diskPath);
          if (!liveSt || !liveSt.isFile()) {
            warnings.push(`Only the name of "${rel}" was kept on that day, and it is not in the archive now.`);
          }
          if (undo || rel.startsWith('books/')) return;
          const asThen =
            liveSt?.size === f.size &&
            (Math.round(liveSt.mtimeMs) === f.mtimeMs || (await sha256FileStreaming(liveAbs).catch(() => null)) === f.sha256);
          if (!asThen) notKept.push(rel);
          return;
        }
        const did = byThatRestore.get(rel);
        if (undo && !did) {
          const liveInfo = await resolveLiveOnDisk(rel);
          if (liveInfo.st) matchedDiskPaths.add(liveInfo.diskPath);
          const live = liveInfo.st ? await safeReadBuf(liveInfo.abs) : null;
          if (live && sha256Buf(live) === f.sha256) unchangedFiles += 1;
          else {
            const shape = draftShape(rel, live);
            if (!shape || shape !== draftShape(rel, await readHistoryObject(base, f.obj, f.sha256))) leftFiles.push(rel);
          }
          return;
        }
        const then = await readHistoryObject(base, f.obj, f.sha256);
        if (!then) {
          throw httpError(
            409,
            `Cannot restore day "${snapshotId}": historical content for "${rel}" is missing or damaged.`
          );
        }
        const liveInfo = await resolveLiveOnDisk(rel);
        const diskPath = liveInfo.diskPath;
        const curBuf = liveInfo.st ? await safeReadBuf(liveInfo.abs) : null;
        if (curBuf) matchedDiskPaths.add(diskPath);
        const buf = asPutBack(rel, then, curBuf);
        if (curBuf && curBuf.equals(buf)) {
          unchangedFiles += 1;
          return;
        }
        if (undo && did.sha256 !== (curBuf ? sha256Buf(curBuf) : null) && !(did.shape && did.shape === draftShape(rel, curBuf))) {
          leftFiles.push(rel);
          return;
        }
        toRestore.push({
          path: rel,
          diskPath,
          existedBefore: Boolean(curBuf),
          beforeSha: curBuf ? sha256Buf(curBuf) : null,
          sha256: sha256Buf(buf),
          buf,
        });
      });

      toRestore.sort((a, b) => (a.path < b.path ? -1 : 1));
      notKept.sort();

      // 2. Files that came after that day.
      //    On Windows and macOS a file renamed only in upper or lower case is still the same file.
      const inAnyCase = new Map([...snapshotPathSet].map((rel) => [rel.toLowerCase(), rel]));
      const newerFiles = [];
      for (const item of currentTracked) {
        if (item.referenceOnly || staysAsItIs(item.path)) continue;
        const diskPath = item.diskPath || item.path;
        if (matchedDiskPaths.has(diskPath)) continue;
        if (snapshotPathSet.has(item.path)) {
          if (diskPath === item.path) continue;
          if (await areSameFile(item.abs, safeResolve(base, ...item.path.split('/')))) continue;
        }
        const alike = inAnyCase.get(item.path.toLowerCase());
        if (alike && (await areSameFile(item.abs, safeResolve(base, ...alike.split('/'))))) continue;
        newerFiles.push({ path: item.path, diskPath, abs: item.abs });
      }

      const toRemove = [];
      if (keepNewerFiles) {
        const broughtBack = new Map(
          (Array.isArray(record.addedByRestore) ? record.addedByRestore : [])
            .filter((x) => x && typeof x.path === 'string')
            .map((x) => [normalizePosix(x.path), x.sha256])
        );
        const leftOver = new Map(); // the files of chapters that come back under another name -> the chapter each is there
        for (const x of undo ? [] : toRestore) {
          const [, msId] = /^manuscripts\/([^/]+)\/manuscript\.json$/i.exec(x.path) || [];
          if (!msId || !x.existedBefore) continue;
          const files = new Map(record.files.filter((f) => f?.path?.startsWith(`manuscripts/${msId}/`)).map((f) => [f.path.split('/').pop(), f.sha256]));
          for (const [file, becomes] of await chaptersLeftOver(base, msId, x.buf, files)) leftOver.set(`manuscripts/${msId}/${file}`, becomes);
        }
        for (const entry of newerFiles) {
          const goes = leftOver.has(entry.path);
          if (!goes && !broughtBack.has(entry.path)) continue;
          const beforeSha = await safeSha256File(entry.abs);
          if (beforeSha && (goes || beforeSha === broughtBack.get(entry.path))) {
            toRemove.push({ path: entry.path, diskPath: entry.diskPath, beforeSha, becomes: leftOver.get(entry.path) });
          } else if (undo && beforeSha) {
            leftFiles.push(entry.path);
          }
        }
        if (undo) {
          const wholeDrafts = await draftsToLeaveWhole(base, record, leftFiles);
          for (const list of [toRestore, toRemove]) {
            for (const x of list) if (wholeDrafts.has(draftOf(x.path))) leftFiles.push(x.path);
            list.splice(0, list.length, ...list.filter((x) => !wholeDrafts.has(draftOf(x.path))));
          }
        }
      } else {
        for (const entry of newerFiles) {
          if (entry.path.startsWith('books/')) continue; // A book is more than the files kept here: it stays.
          const beforeSha = await safeSha256File(entry.abs);
          if (beforeSha) toRemove.push({ path: entry.path, diskPath: entry.diskPath, beforeSha });
        }
      }
      const keptNewerFiles = newerFiles.length - toRemove.length;

      // Going back to the checkpoint made before a restore also takes back the rules that restore added,
      // for notes that are then gone or as they were. A note you changed since keeps its rule.
      leftFiles.sort();
      const newerNow = new Set([...newerFiles.flatMap((x) => (x.diskPath && x.diskPath !== x.path ? [x.path, x.diskPath] : [x.path])), ...leftFiles]);
      for (const x of toRemove) {
        newerNow.delete(x.path);
        if (x.diskPath) newerNow.delete(x.diskPath);
      }
      const rulesToForget = (Array.isArray(record.madePrivateByRestore) ? record.madePrivateByRestore : []).filter(
        (rel) => typeof rel === 'string' && !newerNow.has(rel) && !newerNow.has(normalizePosix(rel))
      );

      if (toRestore.length === 0 && toRemove.length === 0) {
        await forgetRestoreRules(base, rulesToForget);
        await closeAsThatDay(base, record);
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
          madePrivate: [],
          changedMeanwhile: [],
          leftFiles,
          notKept,
          booksNotBroughtBack,
          preservedAt: null,
          warnings,
        };
      }

      const madePrivate = await notesToKeepPrivate(base, record, toRestore);

      // 3. Create pre-restore checkpoint ONLY after all objects verified and only if live files will change.
      let checkpointId = null;
      if (createCheckpoint) {
        const cp = await captureArchiveSnapshotUnlocked(base, {
          name: await nameOfCopyBefore(base, record.day, null, { undo }),
          checkpoint: true,
          prune: false,
        });
        checkpointId = cp.id;
        const added = toRestore.filter((x) => !x.existedBefore).map((x) => ({ path: x.path, sha256: x.sha256 }));
        // What the restore leaves in the files that were here: `sha256` is null for one it takes away.
        const changed = [
          ...toRestore.filter((x) => x.existedBefore).map((x) => {
            const shape = draftShape(x.path, x.buf);
            return { path: x.path, sha256: x.sha256, ...(shape ? { shape } : {}) };
          }),
          ...toRemove.map((x) => ({ path: x.path, sha256: null })),
        ];
        const cpPath = safeResolve(daysDir, `${checkpointId}.json`);
        const cpRecord = await readJsonIfExists(cpPath, null);
        await atomicWriteJson(cpPath, {
          ...cpRecord,
          changedByRestore: changed,
          ...(added.length > 0 ? { addedByRestore: added } : {}),
          ...(madePrivate.length > 0 ? { madePrivateByRestore: madePrivate } : {}),
        });
      }

      // 4. Stage all target bytes and persist the recovery journal (`phase: 'staging'`).
      const nowMs = Date.now();
      const stamp = formatStamp(nowMs);
      const rand = crypto.randomBytes(4).toString('hex');
      const stagingRel = `.trash/.staging-history-restore-${stamp}-${rand}`;
      const preservedRel = `.trash/pre-history-restore-${stamp}-${rand}`;
      const stagingAbs = safeResolve(base, ...stagingRel.split('/'));
      const preservedAbs = safeResolve(base, ...preservedRel.split('/'));

      // `beforeSha` is what the file held when it was compared (null: it was not there), `sha256` what it gets.
      const restorePlan = toRestore.map(({ path: rel, diskPath, existedBefore, beforeSha, sha256 }) => {
        const liveRel = diskPath || rel;
        return {
          path: rel,
          ...(liveRel !== rel ? { diskPath: liveRel } : {}),
          existedBefore,
          beforeSha,
          sha256,
          stagedRel: `${stagingRel}/${liveRel}`,
          backupRel: `${preservedRel}/${liveRel}`,
        };
      });
      const removePlan = toRemove.map(({ path: rel, diskPath, beforeSha, becomes }) => {
        const liveRel = diskPath || rel;
        return {
          path: rel,
          ...(liveRel !== rel ? { diskPath: liveRel } : {}),
          ...(becomes ? { becomes } : {}),
          beforeSha,
          backupRel: `${preservedRel}/${liveRel}`,
        };
      });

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
        madePrivate,
        rulesToForget,
        toRestore: restorePlan,
        toRemove: removePlan,
      };

      try {
        await ensureDir(stagingAbs);
        await ensureDir(preservedAbs);
        await atomicWriteJson(jPath, journal);
        await eachAtOnce(toRestore, (item, i) =>
          atomicWriteFile(safeResolve(base, ...restorePlan[i].stagedRel.split('/')), item.buf)
        );

        if (_faultAfter === 'staging') {
          const err = new Error('Simulated crash after staging phase.');
          err.code = 'SIMULATED_CRASH';
          throw err;
        }

        // 5. Preserve all overwritten / removed current files into `.trash/pre-history-restore-.../`
        //    BEFORE changing a single live file, then advance journal to `swapping`.
        const removeSet = new Set(removePlan);
        await eachAtOnce([...restorePlan, ...removePlan], async (item) => {
          const liveRel = rawPosix(item.diskPath || item.path);
          const liveAbs = safeResolve(base, ...liveRel.split('/'));
          let st = null;
          try {
            st = await fs.stat(liveAbs);
          } catch (err) {
            if (!err || err.code !== 'ENOENT') throw err;
          }
          if (st && st.isFile() && st.size > LARGE_FILE_BYTES) {
            const curSha = await sha256FileStreaming(liveAbs);
            if (curSha !== item.beforeSha) {
              item.changedMeanwhile = true;
              return;
            }
            if (!removeSet.has(item)) {
              const backupAbs = safeResolve(base, ...rawPosix(item.backupRel).split('/'));
              await ensureDir(path.dirname(backupAbs));
              await fs.copyFile(liveAbs, backupAbs);
            }
            return;
          }
          const curBuf = await safeReadBuf(liveAbs);
          if ((curBuf ? sha256Buf(curBuf) : null) !== item.beforeSha) {
            item.changedMeanwhile = true;
            return;
          }
          if (curBuf) await atomicWriteFile(safeResolve(base, ...rawPosix(item.backupRel).split('/')), curBuf);
        });

        // No note is written before the rule that keeps it private, and no mark in a book.
        await keepNotesPrivate(base, madePrivate);
        for (const x of toRestore.filter((f) => /^notes\/[^/]+\.jsonl$/i.test(f.path))) {
          await keepPrivateBack(base, String((await safeReadBuf(safeResolve(base, ...x.path.split('/')))) || ''), String(x.buf));
        }
        await bringingBack(base);
        journal.closedAgain = await closeAsThatDay(base, record);
        const drafts = [...new Set([...toRestore, ...toRemove].map((x) => /^manuscripts\/([^/]+)\//.exec(x.path)?.[1]).filter(Boolean))];
        for (const msId of drafts) {
          const goes = new Set([...toRestore, ...toRemove].map((x) => x.path)), listRel = `manuscripts/${msId}/manuscript.json`;
          const list = toRestore.find((x) => x.path === listRel)?.buf || (await safeReadBuf(safeResolve(base, ...listRel.split('/'))));
          await closeChaptersBack(base, msId, list, toRestore.filter((x) => x.path.startsWith(`manuscripts/${msId}/`) && /\.md$/i.test(x.path)));
          await keepChaptersOpen(base, msId, (file) => !goes.has(`manuscripts/${msId}/${file}`));
        }
        journal.closedMeanwhile = await closeDrafts(base, drafts);
        await numbersChanged(base, await draftsRenumbered(base, toRestore));

        journal.phase = 'swapping';
        await atomicWriteJson(jPath, journal);

        // 6. Atomically write each differing/missing file in place (never deleting directories!).
        const half = Math.max(1, Math.floor(restorePlan.length / 2));
        await eachAtOnce(_faultAfter === 'mid-swap' ? restorePlan.slice(0, half) : restorePlan, async (item) => {
          if (item.changedMeanwhile) return;
          const liveRel = rawPosix(item.diskPath || item.path);
          const bytes = await fs.readFile(safeResolve(base, ...rawPosix(item.stagedRel).split('/')));
          if (_beforeWrite) await _beforeWrite(item.path);
          const written = await replaceIfStill(safeResolve(base, ...liveRel.split('/')), bytes, item.beforeSha);
          if (!written) item.changedMeanwhile = true;
        });
        if (_faultAfter === 'mid-swap') {
          const err = new Error('Simulated crash halfway through restore swap.');
          err.code = 'SIMULATED_CRASH';
          throw err;
        }

        for (const item of removePlan) {
          if (item.changedMeanwhile) continue;
          const liveRel = rawPosix(item.diskPath || item.path);
          if (_beforeWrite) await _beforeWrite(item.path);
          const taken = await takeAwayIfStill(
            safeResolve(base, ...liveRel.split('/')),
            safeResolve(base, ...rawPosix(item.backupRel).split('/')),
            item.beforeSha
          );
          if (!taken) item.changedMeanwhile = true;
        }

        // 7. Mark committed BEFORE cleaning up staging/journal. A note that kept its newer words needs no
        //    new rule, and one that was not taken away keeps the rule it has.
        const kept = new Set(
          [...restorePlan, ...removePlan]
            .filter((x) => x.changedMeanwhile)
            .flatMap((x) => (x.diskPath && x.diskPath !== x.path ? [x.path, x.diskPath] : [x.path]))
        );
        journal.rulesToForget = [
          ...rulesToForget.filter((rel) => !kept.has(rel) && !kept.has(normalizePosix(rel))),
          ...madePrivate.filter((rel) => kept.has(rel) || kept.has(normalizePosix(rel))),
        ];
        journal.finishedAt = new Date().toISOString();
        await atomicWriteJson(jPath, { ...journal, phase: 'committed' });
      } catch (err) {
        if (err && err.code === 'SIMULATED_CRASH') throw err;
        // Not a crash: put back what was already written now, instead of at the next start.
        const back = await finishInterruptedRestore(base, journal, jPath);
        if (!back.ok) {
          throw httpError(
            500,
            `Going back stopped halfway, and this could not be put back yet: ${back.notPutBack.join(', ')}. Alexandria tries again when it next starts.`
          );
        }
        throw err;
      }
      const changedMeanwhile = [...restorePlan, ...removePlan].filter((x) => x.changedMeanwhile).map((x) => x.path).sort();
      const changedMeanwhileSet = new Set(
        [...restorePlan, ...removePlan]
          .filter((x) => x.changedMeanwhile)
          .flatMap((x) => (x.diskPath && x.diskPath !== x.path ? [x.path, x.diskPath] : [x.path]))
      );
      const restoredFiles = restorePlan.filter((x) => !x.changedMeanwhile).length;
      const removedFiles = removePlan.filter((x) => !x.changedMeanwhile).length;
      const finishedAt = journal.finishedAt;

      const tag = await getMachineHistoryTag(base);
      const restoreRecordId = `${stamp}-${tag}`;
      const restoresDir = safeResolve(base, HISTORY_DIR_NAME, HISTORY_RESTORES_SUBDIR);
      // The pages are back already: a record that cannot be written must not turn that into a failure.
      await atomicWriteJson(safeResolve(restoresDir, `${restoreRecordId}.json`), {
        format: 'alexandria-history-restore-record',
        version: 1,
        id: restoreRecordId,
        snapshotId,
        day: record.day,
        at: finishedAt,
        machineTag: tag,
        keepNewerFiles: Boolean(keepNewerFiles),
        restoredFiles,
        unchangedFiles,
        keptNewerFiles,
        removedFiles,
        preservedAt: preservedRel,
      }).catch(() => warnings.push('The record of this restore for your other computers could not be written.'));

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
        restoredFiles,
        unchangedFiles,
        keptNewerFiles,
        removedFiles,
        madePrivate: madePrivate.filter((rel) => !changedMeanwhileSet.has(rel) && !changedMeanwhileSet.has(normalizePosix(rel))),
        changedMeanwhile,
        leftFiles,
        notKept,
        booksNotBroughtBack,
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
      //    The day is back, so nothing here may turn it into a failure. While the journal stays, the next
      //    restore or the next start tidies up.
      try {
        await openDrafts(base, journal.closedMeanwhile);
        await forgetRestoreRules(base, journal.rulesToForget);
        const removed = removePlan.filter((x) => !x.changedMeanwhile);
        await pruneObsidianManifestPaths(base, removed.map((x) => x.path), removed).catch(() => {});
        await fs.rm(stagingAbs, { recursive: true, force: true }).catch(() => {});
        await fs.unlink(jPath).catch(() => {});
      } catch {
        warnings.push('Some notes are still closed to agents that were open before. That is put right with the next start.');
      }

      await refreshLiveIndexes(base);
      notifyArchiveChanged(base, {
        changes: [
          {
            kind: 'history',
            action: 'restored-archive',
            snapshotId,
            day: record.day,
            restoredFiles,
          },
        ],
      });

      return report;
    })
  );
  await import('../check/index.mjs').then(({ keepWritten }) => keepWritten(base)).catch(() => {});
  return done;
}

export async function restoreArchiveToDaySafe(
  archiveDir,
  snapshotId,
  { keepNewerFiles = true, createCheckpoint = true, undo = false, _faultAfter = null, _beforeWrite = null } = {}
) {
  return restoreArchiveToDay(archiveDir, snapshotId, {
    keepNewerFiles,
    createCheckpoint,
    undo,
    _faultAfter,
    _beforeWrite,
  });
}

/**
 * Detect and recover an interrupted whole-archive restore on startup (or via `POST /api/history/recover`).
 * Deterministically leaves the archive in either the exact `old` state (`staging` or `swapping`)
 * or the exact `new` state (`committed`), and records which state it ended in.
 * A restore begun on another computer is left to that computer, unless you ask to end it `here`.
 */
export async function recoverInterruptedHistoryRestore(archiveDir, { here = false } = {}) {
  const base = path.resolve(archiveDir);
  const jPath = await historyRestoreJournalPath(base);
  const find = async () => {
    const own = await readJsonIfExists(jPath, null);
    const found = own && typeof own === 'object' && own.phase ? [{ abs: jPath, journal: own }] : [];
    return here ? [...found, ...(await restoresElsewhere(base, jPath))] : found;
  };
  const nothingToDo = async () => {
    const lastReport = await readJsonIfExists(reportPath(base), null);
    return { interrupted: false, recovered: false, endedIn: lastReport ? lastReport.endedIn : null, lastReport };
  };
  if ((await find()).length === 0) return nothingToDo();

  return withExclusiveArchiveAccess(base, () =>
    withHistoryLock(base, async () => {
      let report = null;
      for (const { abs, journal } of await find()) {
        const next = await finishInterruptedRestore(base, journal, abs);
        if (!report || !next.ok) report = next;
      }
      return report || nothingToDo();
    })
  );
}

/** The bytes a file held before the restore: from the copy put aside, or else from the checkpoint. */
async function bytesBefore(base, current, item, checkpointFiles) {
  const copy = await safeReadBuf(safeResolve(base, ...rawPosix(item.backupRel).split('/')));
  if (copy && sha256Buf(copy) === item.beforeSha) return copy;
  const files = await checkpointFiles();
  const f = files.find((x) => x && x.path === item.path && x.sha256 === item.beforeSha);
  return f ? readHistoryObject(base, f.obj, f.sha256) : null;
}

/**
 * End an unfinished restore in the old or the new state. The caller holds the archive and the history lock.
 * If a file cannot be put back, the others still are, the journal stays, and the report is not `ok`.
 */
async function finishInterruptedRestore(base, current, jPath) {
  const recoveredAt = new Date().toISOString();
  const stagingAbs = current.stagingRel ? safeResolve(base, ...current.stagingRel.split('/')) : null;
  const rulesAdded = Array.isArray(current.madePrivate) ? current.madePrivate : [];

  if (current.phase === 'staging') {
    await forgetRestoreRules(base, rulesAdded);
    await openDrafts(base, current.closedMeanwhile);
    await openAgain(base, current.closedAgain);
    if (stagingAbs) await fs.rm(stagingAbs, { recursive: true, force: true }).catch(() => {});
    if (current.preservedRel) await fs.rmdir(safeResolve(base, ...current.preservedRel.split('/'))).catch(() => {}); // only if empty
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
    const notPutBack = [];
    const left = new Set(); // changed since the restore wrote them, perhaps: they may hold that day's words
    const markLeft = (item) => {
      left.add(item.path);
      if (item.diskPath) left.add(item.diskPath);
    };
    let files = null;
    const checkpointFiles = async () => {
      if (!files) {
        const cpPath = current.checkpointId && safeResolve(base, HISTORY_DIR_NAME, 'days', `${current.checkpointId}.json`);
        const cp = cpPath ? await readJsonIfExists(cpPath, null).catch(() => null) : null;
        files = Array.isArray(cp?.files) ? cp.files : [];
      }
      return files;
    };

    // Put back every file that holds what the restore wrote, and every one that is missing. A file that
    // holds anything else was not reached yet, or was changed since by another program: leave it.
    await eachAtOnce([...restoreList, ...removeList], async (item) => {
      if (item.changedMeanwhile) return;
      const liveAbs = safeResolve(base, ...rawPosix(item.diskPath || item.path).split('/'));
      try {
        const liveSha = await safeSha256File(liveAbs);
        if (liveSha === item.beforeSha) return;
        if (liveSha && liveSha !== item.sha256) {
          markLeft(item);
          return;
        }
        if (item.beforeSha) {
          const aside = safeResolve(base, ...rawPosix(item.backupRel).split('/'));
          let asideStat = null;
          try {
            asideStat = await fs.stat(aside);
          } catch (err) {
            if (!err || err.code !== 'ENOENT') throw err;
          }
          if (asideStat && asideStat.isFile() && asideStat.size > LARGE_FILE_BYTES) {
            const asideSha = await sha256FileStreaming(aside);
            if (asideSha !== item.beforeSha) {
              notPutBack.push(item.path);
            } else {
              await ensureDir(path.dirname(liveAbs));
              let changed = false;
              const beforeRename = () =>
                mustStillBe(liveAbs, liveSha).catch((err) => {
                  changed = Boolean(err[changedSince]);
                  throw err;
                });
              try {
                await renameWithRetry(aside, liveAbs, { beforeRename });
              } catch (err) {
                if (changed) markLeft(item);
                else throw err;
              }
            }
            return;
          }
          const before = await bytesBefore(base, current, item, checkpointFiles);
          if (!before) notPutBack.push(item.path);
          else if (!(await replaceIfStill(liveAbs, before, liveSha))) markLeft(item);
        } else {
          const aside = safeResolve(base, ...rawPosix(item.backupRel).split('/'));
          if (!(await takeAwayIfStill(liveAbs, aside, liveSha))) markLeft(item);
        }
      } catch {
        notPutBack.push(item.path);
      }
    });

    if (notPutBack.length > 0) {
      await refreshLiveIndexes(base);
      const report = {
        ok: false,
        interrupted: true,
        recovered: false,
        endedIn: null,
        phaseAtCrash: 'swapping',
        snapshotId: current.snapshotId,
        day: current.day,
        at: recoveredAt,
        checkpointId: current.checkpointId || null,
        preservedAt: current.preservedRel || null,
        notPutBack: notPutBack.sort(),
        message: 'A whole-archive restore stopped halfway through, and some files could not be put back yet.',
      };
      await writeRestoreReport(base, report);
      return report;
    }

    const madePrivate = rulesAdded.filter((rel) => left.has(rel));
    await openDrafts(base, current.closedMeanwhile);
    await openAgain(base, current.closedAgain?.filter(({ msId }) => ![...left].some((rel) => rel.startsWith(`manuscripts/${msId}/`))));
    await forgetRestoreRules(base, rulesAdded.filter((rel) => !left.has(rel)));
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
      madePrivate,
      message: 'A whole-archive restore stopped halfway through and was rolled back cleanly to the previous state.',
    };
    await writeRestoreReport(base, report);
    return report;
  }

  // phase === 'committed' (all files were already written; finish cleanup in the new state).
  await openDrafts(base, current.closedMeanwhile);
  await forgetRestoreRules(base, Array.isArray(current.rulesToForget) ? current.rulesToForget : []);
  const committedRemoved = (Array.isArray(current.toRemove) ? current.toRemove : [])
    .filter((x) => x && !x.changedMeanwhile && x.path);
  await pruneObsidianManifestPaths(base, committedRemoved.map((x) => x.path), committedRemoved).catch(() => {});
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
  const jPath = await historyRestoreJournalPath(base);
  const pendingJournal = await readJsonIfExists(jPath, null);
  const elsewhere = await restoresElsewhere(base, jPath);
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
    elsewhere: elsewhere.map(({ journal }) => ({ day: journal.day, startedAt: journal.startedAt, phase: journal.phase })),
    lastReport,
    recentRestores: recentRestores.slice(0, 20),
  };
}
