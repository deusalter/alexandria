import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import { moveToTrash, safeResolve } from '../fs-atomic.mjs';
import { acknowledgeLocalFileChange, findIdenticalWaitingCopiesForFile } from '../sync/identical-hold.mjs';
import {
  assertManuscriptId,
  hashBytes,
  listDirSafe,
  numberInName,
  manuscriptDir,
} from './paths.mjs';

function archiveTrashDir(archiveDir) {
  return safeResolve(archiveDir, '.trash');
}

/**
 * The name a file of this draft had before `moveToTrash` in `fs-atomic.mjs` put it into `.trash/`, else null: from
 * `<timestamp>-<unique>-manuscripts__<msId>__<file>`, or from `<timestamp>-<unique>-<hash of its path>-<file>` where that
 * would be too long.
 */
function trashedFileOf(trashFileName, msId) {
  const [, name] = /^[^-]+-[^-]+-(.+)$/.exec(trashFileName) || [];
  const flat = `manuscripts__${msId}__`;
  if (name?.startsWith(flat)) return name.includes('__', flat.length) ? null : name.slice(flat.length);
  const m = /^([0-9a-f]{10})-(.+)$/i.exec(name || '');
  if (!m) return null;
  const hashOf = (rel) => crypto.createHash('sha256').update(rel, 'utf8').digest('hex').slice(0, 10);
  return ['/', '\\'].some((sep) => hashOf(['manuscripts', msId, m[2]].join(sep)) === m[1]) ? m[2] : null;
}

function parseTrashedChapterName(trashFileName, msId) {
  const originalFile = trashedFileOf(trashFileName, msId);
  if (!originalFile) return null;

  const n = numberInName(originalFile);
  if (n === null) return null;

  const timestamp = trashFileName.split('-')[0] || '';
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
export async function trashChapterFile(archiveDir, msId, fileName, { includeWaitingCopies = true } = {}) {
  if (!fileName) return null;
  const srcPath = safeResolve(manuscriptDir(archiveDir, msId), fileName);
  const srcBuf = includeWaitingCopies ? await fs.readFile(srcPath).catch(() => null) : null;
  const waitingCopies = srcBuf
    ? await findIdenticalWaitingCopiesForFile(archiveDir, `manuscripts/${msId}/${fileName}`, srcBuf).catch(() => [])
    : [];
  const moved = await moveToTrash(archiveDir, srcPath);
  for (const copy of waitingCopies) {
    await moveToTrash(archiveDir, copy.abs).catch(() => null);
  }
  await acknowledgeLocalFileChange(archiveDir, `manuscripts/${msId}/${fileName}`).catch(() => {});
  return moved;
}

/**
 * Return every chapter number `n` that has ever been moved to `<archive>/.trash/`
 * for this manuscript, so `nextN` never reuses a trashed chapter's number. `msId` is only compared with the names there,
 * so it may be any folder that a person put among the drafts.
 */
export async function listTrashedChapterNs(archiveDir, msId) {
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
  return new Set([...(await trashedChapters(archiveDir, msId)).values()].flatMap((revs) => [...revs]));
}

/** What lies in the trash of each `.md` file of this draft: a Map from its name, in small letters, to a Set of revisions. */
export async function trashedChapters(archiveDir, msId) {
  const files = new Map();
  const trashDir = archiveTrashDir(archiveDir);
  const entries = await listDirSafe(trashDir);
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const name = trashedFileOf(entry.name, msId)?.normalize('NFC').toLowerCase();
    if (!name?.endsWith('.md')) continue;
    try {
      const buf = await fs.readFile(safeResolve(trashDir, entry.name));
      files.set(name, (files.get(name) || new Set()).add(hashBytes(buf)));
    } catch (err) {
      if (!err || err.code !== 'ENOENT') throw err;
    }
  }
  return files;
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

/**
 * The original filename of a trashed chapter plan (`manuscripts/<msId>/plans/<file>`) or null.
 */
function trashedPlanFileOf(trashFileName, msId) {
  const [, name] = /^[^-]+-[^-]+-(.+)$/.exec(trashFileName) || [];
  const flat = `manuscripts__${msId}__plans__`;
  if (name?.startsWith(flat)) return name.includes('__', flat.length) ? null : name.slice(flat.length);
  const m = /^([0-9a-f]{10})-(.+)$/i.exec(name || '');
  if (!m) return null;
  const hashOf = (rel) => crypto.createHash('sha256').update(rel, 'utf8').digest('hex').slice(0, 10);
  return ['/', '\\'].some((sep) => hashOf(['manuscripts', msId, 'plans', m[2]].join(sep)) === m[1]) ? m[2] : null;
}

/**
 * Find the most recently trashed plan file for chapter `n` in `<archive>/.trash/`
 * and read its exact bytes. Returns null if no trashed copy exists.
 */
export async function findLatestTrashedPlan(archiveDir, msId, n) {
  assertManuscriptId(msId);
  const trashDir = archiveTrashDir(archiveDir);
  const entries = await listDirSafe(trashDir);
  const matches = [];

  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const originalFile = trashedPlanFileOf(entry.name, msId);
    if (!originalFile) continue;
    const fileN = numberInName(originalFile);
    if (fileN === n) {
      matches.push({ trashFileName: entry.name, originalFile, n: fileN });
    }
  }

  if (matches.length === 0) return null;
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
