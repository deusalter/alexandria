// Keeps chapter-number-tied plan files in lockstep whenever chapters are renumbered, removed, or restored,
// and enforces strict archive boundaries (never following a symlinked or junctioned `plans/` directory or file).
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  atomicWriteFile,
  atomicWriteJson,
  ensureDir,
  moveToTrash,
  readJsonIfExists,
  renameWithRetry,
  safeResolve,
} from '../fs-atomic.mjs';
import { FIRST, numberOf } from './chapter-numbers.mjs';
import { chapterFileName, formatChapterKey, manuscriptDir } from './paths.mjs';
import { formatPlan, parsePlan } from './plans.mjs';
import { findLatestTrashedPlan } from './trash.mjs';

const PLANS_DIR = 'plans';
const RENUM_JOURNAL = '.renum-plan.json';
const PLAN_MD_RE = /^(\d+)(?:-[^.]+)?\.md$/i;
const comparePlanNames = (a, b) => a.localeCompare(b, undefined, { numeric: true });

export function planNumberFromName(fileName) {
  const m = PLAN_MD_RE.exec(String(fileName || ''));
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isInteger(n) && n >= 1 ? n : null;
}

/**
 * Inspect `<msDir>/plans` using `lstat` (never following symlinks or Windows junctions).
 * Safe to call for any folder under `manuscripts/` without throwing on unrelated folder names.
 */
export async function inspectPlansDirAt(msDir) {
  const dir = path.join(msDir, PLANS_DIR);
  try {
    const st = await fs.lstat(dir);
    if (st.isSymbolicLink() || !st.isDirectory()) {
      return { dir, exists: true, safe: false };
    }
    return { dir, exists: true, safe: true };
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      return { dir, exists: false, safe: true };
    }
    return { dir, exists: true, safe: false };
  }
}

/**
 * Inspect `manuscripts/<msId>/plans` using `lstat` (validates `msId` first).
 */
export async function inspectOwnPlansDir(archiveDir, msId) {
  return inspectPlansDirAt(manuscriptDir(archiveDir, msId));
}

/**
 * Finish any interrupted plan renumbering recorded in `<plansDir>/.renum-plan.json`
 * so no plan file can stay stranded in a `.renum-*.md.tmp` temporary file after a crash.
 */
export async function recoverPendingPlanRenames(plansDir) {
  const journalPath = safeResolve(plansDir, RENUM_JOURNAL);
  const journal = await readJsonIfExists(journalPath, null);
  if (!journal || !Array.isArray(journal.moves)) return;

  const validMoves = journal.moves.filter(
    (m) => m && typeof m.tmpName === 'string' && typeof m.targetName === 'string' && typeof m.nextText === 'string'
  );
  const targetsLower = new Set(validMoves.map((m) => m.targetName.toLowerCase()));

  const fileExists = (p) => fs.lstat(p).then((st) => !st.isSymbolicLink() && st.isFile()).catch(() => false);
  let anyPending = false;
  for (const m of validMoves) {
    if (await fileExists(safeResolve(plansDir, m.tmpName))) {
      anyPending = true;
      break;
    }
    if (typeof m.oldName === 'string' && !targetsLower.has(m.oldName.toLowerCase()) && (await fileExists(safeResolve(plansDir, m.oldName)))) {
      anyPending = true;
      break;
    }
    if (!(await fileExists(safeResolve(plansDir, m.targetName)))) {
      anyPending = true;
      break;
    }
  }

  // If every target is already present and no temp or unmoved source files remain,
  // Phase B already completed (only journal cleanup failed): never overwrite newer user edits.
  if (anyPending) {
    // Step 1: Write every destination atomically first (idempotent at every interruption point).
    for (const m of validMoves) {
      await atomicWriteFile(safeResolve(plansDir, m.targetName), Buffer.from(m.nextText, 'utf8'));
    }
    // Step 2: Remove temp files and ONLY old source names that are not themselves a destination of another move.
    for (const m of validMoves) {
      await fs.rm(safeResolve(plansDir, m.tmpName), { force: true }).catch(() => {});
      if (typeof m.oldName === 'string' && !targetsLower.has(m.oldName.toLowerCase())) {
        await fs.rm(safeResolve(plansDir, m.oldName), { force: true }).catch(() => {});
      }
    }
  }
  await fs.rm(journalPath, { force: true }).catch(() => {});
}

/**
 * List regular, non-symlinked `.md` files directly inside a verified `plans/` directory.
 */
export async function listSafePlanFiles(plansDir) {
  let names;
  try {
    names = await fs.readdir(plansDir);
  } catch (err) {
    if (err && (err.code === 'ENOENT' || err.code === 'ENOTDIR')) return [];
    throw err;
  }
  const out = [];
  for (const name of names) {
    if (name.startsWith('.') || !name.toLowerCase().endsWith('.md')) continue;
    const full = safeResolve(plansDir, name);
    try {
      const st = await fs.lstat(full);
      if (!st.isSymbolicLink() && st.isFile()) {
        out.push({ name, full, st });
      }
    } catch {
      // ignore disappeared or unreadable entries
    }
  }
  out.sort((a, b) => comparePlanNames(a.name, b.name));
  return out;
}

function withNumberingFront(raw, numbering) {
  const parsed = parsePlan(raw);
  const nextNumbering = numbering && numbering !== FIRST ? numbering : '';
  const formatted = formatPlan({ ...parsed, numbering: nextNumbering });
  return formatted || raw;
}

/**
 * Unified handler that moves, trashes, or restores chapter plans whenever chapter numbers change:
 * - Renumbering (`from !== to` + `chapters`): moves only plans whose numbering matches `from` from each old
 *   number (`was`) to its new number (`ref`), stamping `numbering: <to>` with a crash-safe rename journal.
 *   Stale plans from other numberings are never promoted or remapped.
 * - Removal (`removedNs`): moves real regular plan files for removed chapters to `.trash/`.
 * - Restoration (`restoredNs`): restores the latest trashed plan for each restored chapter when no live plan exists.
 */
export async function syncPlansForChapters(
  archiveDir,
  msId,
  { from = null, to = null, chapters = [], removedNs = [], restoredNs = [] } = {}
) {
  const dirInfo = await inspectOwnPlansDir(archiveDir, msId);
  if (!dirInfo.safe) return;
  const dir = dirInfo.dir;
  if (dirInfo.exists) {
    await recoverPendingPlanRenames(dir);
  }

  // 1. Renumbering (e.g. Obsidian re-import shifting chapter numbers)
  if (from && to && from !== to && Array.isArray(chapters) && chapters.length > 0 && dirInfo.exists) {
    const files = await listSafePlanFiles(dir);
    if (files.length > 0) {
      const oldToNew = new Map();
      const takenNewNs = new Set();
      for (const c of chapters) {
        const newN = Number(numberOf(c.ref));
        if (Number.isInteger(newN) && newN >= 1) takenNewNs.add(newN);
        if (c.was) {
          const oldN = Number(numberOf(c.was));
          if (Number.isInteger(oldN) && oldN >= 1 && Number.isInteger(newN) && newN >= 1) {
            oldToNew.set(oldN, { newN, label: c.label || '' });
          }
        }
      }

      const moves = [];
      const toTrash = [];
      for (const f of files) {
        const oldN = planNumberFromName(f.name);
        if (oldN === null) continue;
        const raw = await fs.readFile(f.full, 'utf8').catch(() => null);
        if (raw === null) continue;
        const parsed = parsePlan(raw);
        const planNum = parsed.numbering || FIRST;
        // Only remap plans that provably belong to the `from` numbering; stale/unknown plans stay untied.
        if (planNum !== from) continue;

        if (oldToNew.has(oldN)) {
          const { newN, label } = oldToNew.get(oldN);
          const slugMatch = /^\d+(-[^.]+)\.md$/i.exec(f.name);
          const targetName = slugMatch
            ? `${formatChapterKey(newN)}${slugMatch[1]}.md`
            : chapterFileName(newN, label || `Chapter ${newN}`);
          const nextText = withNumberingFront(raw, to);
          const tmpName = `.renum-${process.pid}-${crypto.randomBytes(4).toString('hex')}.md.tmp`;
          moves.push({
            oldName: f.name,
            oldFull: f.full,
            targetName,
            targetFull: safeResolve(dir, targetName),
            tmpName,
            tmpFull: safeResolve(dir, tmpName),
            nextText,
          });
        } else if (takenNewNs.has(oldN)) {
          // Another chapter now occupies this old number; retire the orphaned plan to .trash/ so it cannot attach to the new chapter.
          toTrash.push(f.full);
        }
      }

      // If an unmoved stale plan already sits at a destination filename, retire it to .trash/ rather than overwriting it.
      const movedOldLower = new Set(moves.map((m) => m.oldName.toLowerCase()));
      const moveTargetsLower = new Set(moves.map((m) => m.targetName.toLowerCase()));
      for (const f of files) {
        const low = f.name.toLowerCase();
        if (!movedOldLower.has(low) && moveTargetsLower.has(low) && !toTrash.includes(f.full)) {
          toTrash.push(f.full);
        }
      }

      for (const abs of toTrash) {
        await moveToTrash(archiveDir, abs);
      }

      if (moves.length > 0) {
        const journalPath = safeResolve(dir, RENUM_JOURNAL);
        // Write journal before Phase A so an interrupted renumbering recovers cleanly on next read/sync
        await atomicWriteJson(journalPath, {
          from,
          to,
          moves: moves.map((m) => ({
            oldName: m.oldName,
            tmpName: m.tmpName,
            targetName: m.targetName,
            nextText: m.nextText,
          })),
        });
        // Phase A: move all shifting plans to unique temp files so swaps/shifts never collide
        for (const m of moves) {
          await renameWithRetry(m.oldFull, m.tmpFull);
        }
        // Phase B: write updated numbering atomically to each final target and clean up temp files
        for (const m of moves) {
          await atomicWriteFile(m.targetFull, Buffer.from(m.nextText, 'utf8'));
          await fs.rm(m.tmpFull, { force: true }).catch(() => {});
        }
        await fs.rm(journalPath, { force: true }).catch(() => {});
      }
    }
  }

  // 2. Removal: move matching real plan files for removed chapters to `.trash/`
  const removeSet = new Set(
    [...removedNs].map(Number).filter((n) => Number.isInteger(n) && n >= 1)
  );
  if (removeSet.size > 0 && dirInfo.exists) {
    const files = await listSafePlanFiles(dir);
    for (const f of files) {
      const n = planNumberFromName(f.name);
      if (n !== null && removeSet.has(n)) {
        await moveToTrash(archiveDir, f.full);
      }
    }
  }

  // 3. Restoration: recover the latest trashed plan for each restored chapter if no live plan exists
  const restoreList = [...new Set([...restoredNs].map(Number).filter((n) => Number.isInteger(n) && n >= 1))];
  if (restoreList.length > 0) {
    const liveFiles = dirInfo.exists ? await listSafePlanFiles(dir) : [];
    const liveNs = new Set(liveFiles.map((f) => planNumberFromName(f.name)).filter((n) => n !== null));
    for (const n of restoreList) {
      if (liveNs.has(n)) continue;
      const trashed = await findLatestTrashedPlan(archiveDir, msId, n);
      if (!trashed) continue;
      await ensureDir(dir);
      const recheck = await inspectOwnPlansDir(archiveDir, msId);
      if (!recheck.safe) return;
      const targetName = path.posix.basename(trashed.originalFile);
      await atomicWriteFile(safeResolve(dir, targetName), trashed.buf);
      liveNs.add(n);
    }
  }
}
