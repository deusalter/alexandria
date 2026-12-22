import fs from 'node:fs/promises';
import { moveToTrash, safeResolve } from '../fs-atomic.mjs';
import {
  assertManuscriptId,
  hashBytes,
  listDirSafe,
  manuscriptDir,
} from './paths.mjs';

function archiveTrashDir(archiveDir) {
  return safeResolve(archiveDir, '.trash');
}

/**
 * Parse a `<archive>/.trash/<timestamp>-<unique>-manuscripts__<msId>__<file>` entry
 * created by `moveToTrash` in `fs-atomic.mjs`.
 */
function parseTrashedChapterName(trashFileName, msId) {
  const marker = `-manuscripts__${msId}__`;
  const idx = trashFileName.indexOf(marker);
  if (idx === -1) return null;

  const originalFile = trashFileName.slice(idx + marker.length);
  if (!originalFile || originalFile.includes('__')) return null;

  const m = /^(\d+)(?:-(.*))?\.md$/i.exec(originalFile);
  if (!m) return null;

  const n = parseInt(m[1], 10);
  if (!Number.isInteger(n) || n < 1) return null;

  const timestamp = trashFileName.slice(0, idx).split('-')[0] || '';
  return {
    trashFileName,
    originalFile,
    n,
    timestamp,
  };
}

/**
 * Move a chapter file into `<archive>/.trash/` using `moveToTrash` from `fs-atomic.mjs`.
 * Returns the destination trash path, or null if the file did not exist.
 */
export async function trashChapterFile(archiveDir, msId, fileName) {
  if (!fileName) return null;
  const srcPath = safeResolve(manuscriptDir(archiveDir, msId), fileName);
  return moveToTrash(archiveDir, srcPath);
}

/**
 * Return every chapter number `n` that has ever been moved to `<archive>/.trash/`
 * for this manuscript, so `nextN` never reuses a trashed chapter's number.
 */
export async function listTrashedChapterNs(archiveDir, msId) {
  assertManuscriptId(msId);
  const ns = new Set();
  const entries = await listDirSafe(archiveTrashDir(archiveDir));
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const parsed = parseTrashedChapterName(entry.name, msId);
    if (parsed) ns.add(parsed.n);
  }
  return ns;
}

/**
 * Return the set of content revision hashes of every `.md` file currently in `<archive>/.trash/`
 * for this manuscript. Used to distinguish leftovers of an interrupted save from hand-added files.
 */
export async function listTrashedChapterRevs(archiveDir, msId) {
  const revs = new Set();
  const trashDir = archiveTrashDir(archiveDir);
  const entries = await listDirSafe(trashDir);
  const marker = `-manuscripts__${msId}__`;

  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const idx = entry.name.indexOf(marker);
    if (idx === -1) continue;
    const originalFile = entry.name.slice(idx + marker.length);
    if (!originalFile || originalFile.includes('__') || !originalFile.toLowerCase().endsWith('.md')) {
      continue;
    }
    try {
      const buf = await fs.readFile(safeResolve(trashDir, entry.name));
      revs.add(hashBytes(buf));
    } catch (err) {
      if (!err || err.code !== 'ENOENT') throw err;
    }
  }
  return revs;
}

/**
 * Find the most recently trashed copy of chapter `n` in `<archive>/.trash/`
 * and read its exact bytes. Returns null if no trashed copy exists.
 */
export async function findLatestTrashedChapter(archiveDir, msId, n) {
  assertManuscriptId(msId);
  const trashDir = archiveTrashDir(archiveDir);
  const entries = await listDirSafe(trashDir);
  const matches = [];

  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const parsed = parseTrashedChapterName(entry.name, msId);
    if (parsed && parsed.n === n) {
      matches.push(parsed);
    }
  }

  if (matches.length === 0) return null;

  // Timestamp prefix is ISO basic (`YYYYMMDDTHHMMSSmmmZ`), so descending sort puts newest first.
  matches.sort((a, b) => (a.trashFileName < b.trashFileName ? 1 : a.trashFileName > b.trashFileName ? -1 : 0));

  for (const match of matches) {
    try {
      const fullPath = safeResolve(trashDir, match.trashFileName);
      const buf = await fs.readFile(fullPath);
      return {
        trashedFile: match.trashFileName,
        originalFile: match.originalFile,
        buf,
        text: buf.toString('utf8'),
        rev: hashBytes(buf),
      };
    } catch (err) {
      if (err && err.code === 'ENOENT') continue;
      throw err;
    }
  }

  return null;
}
