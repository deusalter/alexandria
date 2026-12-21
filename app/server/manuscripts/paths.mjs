import fs from 'node:fs/promises';
import path from 'node:path';
import { contentRevision, safeResolve } from '../fs-atomic.mjs';
import { httpError } from '../http.mjs';
import { enqueueWrite } from '../writes.mjs';

export const MAX_UNDO_BYTES = 4 * 1024 * 1024; // 4 MB
export const MAX_CHAPTER_N = 999999;

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const MAX_SLUG_BYTES = 60;

/**
 * Deterministic SHA-256 content revision (delegates to fs-atomic.mjs `contentRevision`).
 */
export function hashBytes(data) {
  return contentRevision(data ?? '');
}

export const EMPTY_REV = hashBytes(Buffer.alloc(0));

export function assertPlainObject(value, label = 'Request body') {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw httpError(400, `${label} must be a JSON object.`);
  }
  for (const key of Object.keys(value)) {
    if (FORBIDDEN_KEYS.has(key)) {
      throw httpError(400, `${label} contains a forbidden property name.`);
    }
  }
  return value;
}

export function assertManuscriptId(msId) {
  if (
    typeof msId !== 'string' ||
    !/^ms-[a-z0-9-]+$/i.test(msId) ||
    msId.includes('..')
  ) {
    throw httpError(400, 'Invalid manuscript id.');
  }
  return msId;
}

export function assertVersionId(versionId) {
  if (
    typeof versionId !== 'string' ||
    !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(versionId) ||
    versionId.includes('..')
  ) {
    throw httpError(400, 'Invalid version id.');
  }
  return versionId;
}

export function parseChapterN(raw, label = 'Chapter number') {
  if (typeof raw === 'number') {
    if (!Number.isInteger(raw) || raw < 1 || raw > MAX_CHAPTER_N) {
      throw httpError(400, `${label} must be an integer between 1 and ${MAX_CHAPTER_N}.`);
    }
    return raw;
  }
  if (typeof raw === 'string' && /^\d+$/.test(raw)) {
    const n = Number(raw);
    if (Number.isInteger(n) && n >= 1 && n <= MAX_CHAPTER_N) {
      return n;
    }
  }
  throw httpError(400, `${label} must be a positive integer.`);
}

export function formatChapterKey(n) {
  return String(n).padStart(2, '0');
}

export function formatChapterId(msId, n) {
  return `${msId}/${formatChapterKey(n)}`;
}

/**
 * Turn any chapter title (empty, very long, or in any script) into a slug
 * safe on Windows, macOS and Linux.
 */
export function chapterSlug(title, fallback = 'chapter') {
  const raw = String(title ?? '')
    .normalize('NFC')
    .toLowerCase();

  const cleaned = raw
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '');

  if (!cleaned) return fallback;

  let out = '';
  let byteLen = 0;
  for (const ch of cleaned) {
    const chBytes = Buffer.byteLength(ch, 'utf8');
    if (byteLen + chBytes > MAX_SLUG_BYTES) break;
    out += ch;
    byteLen += chBytes;
  }

  out = out.replace(/^-+|-+$/g, '');
  out = out.replace(/^\p{M}+/u, '');
  out = out.replace(/^-+|-+$/g, '');

  return out || fallback;
}

/**
 * Build a cross-platform safe chapter filename `<nn>-<slug>.md`.
 * Always begins with `<nn>-`, which prevents Windows reserved device names.
 */
export function chapterFileName(n, title) {
  const nn = formatChapterKey(n);
  const slug = chapterSlug(title, 'chapter');
  return `${nn}-${slug}.md`;
}

export function manuscriptDir(archiveDir, msId) {
  assertManuscriptId(msId);
  return safeResolve(archiveDir, 'manuscripts', msId);
}

export function manuscriptMetaPath(archiveDir, msId) {
  return safeResolve(manuscriptDir(archiveDir, msId), 'manuscript.json');
}

export function manuscriptUndoPath(archiveDir, msId) {
  assertManuscriptId(msId);
  return safeResolve(archiveDir, '.alexandria', 'undo', `${msId}.json`);
}

export function manuscriptVersionsDir(archiveDir, msId) {
  return safeResolve(manuscriptDir(archiveDir, msId), 'versions');
}

export function manuscriptVersionsTextDir(archiveDir, msId) {
  return safeResolve(manuscriptVersionsDir(archiveDir, msId), 'text');
}

/**
 * Serialize writes to a manuscript using the shared `enqueueWrite` queue from `writes.mjs`
 * under the same per-manuscript resource key (`manuscript::<msId>`) used by `saveManuscriptChapter`.
 */
export function withManuscriptLock(archiveDir, msId, fn) {
  assertManuscriptId(msId);
  const resolved = path.resolve(archiveDir);
  const normalized = process.platform === 'win32' ? resolved.toLowerCase() : resolved;
  return enqueueWrite(`${normalized}::manuscript::${msId}`, fn);
}

export async function listDirSafe(dirPath) {
  try {
    return await fs.readdir(dirPath, { withFileTypes: true });
  } catch (err) {
    if (err && err.code === 'ENOENT') return [];
    throw err;
  }
}

export function isSameFileName(a, b) {
  if (!a || !b) return false;
  if (a === b) return true;
  if (a.normalize('NFC') === b.normalize('NFC')) return true;
  if (process.platform === 'win32' || process.platform === 'darwin') {
    return a.normalize('NFC').toLowerCase() === b.normalize('NFC').toLowerCase();
  }
  return false;
}

/**
 * Locate the on-disk Markdown file for a chapter metadata record.
 * Handles exact file match, macOS NFC/NFD normalization, and old-archive `<nn>-*.md` fallback.
 */
export async function findChapterFileOnDisk(msDir, chapter, dirEntries = null) {
  const declaredFile = chapter && typeof chapter.file === 'string' && chapter.file ? chapter.file : null;
  if (declaredFile) {
    const directPath = safeResolve(msDir, declaredFile);
    try {
      const st = await fs.stat(directPath);
      if (st.isFile()) {
        return { file: declaredFile, fullPath: directPath };
      }
    } catch (err) {
      if (!err || err.code !== 'ENOENT') throw err;
    }
  }

  const entries = dirEntries || (await listDirSafe(msDir));
  const mdFiles = entries
    .filter((d) => d.isFile() && d.name.toLowerCase().endsWith('.md'))
    .map((d) => d.name)
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }));

  if (declaredFile) {
    const targetNfc = declaredFile.normalize('NFC');
    const normMatch = mdFiles.find((name) => name.normalize('NFC') === targetNfc);
    if (normMatch) {
      return { file: normMatch, fullPath: safeResolve(msDir, normMatch) };
    }
  }

  const chNum = chapter && Number.isInteger(Number(chapter.n)) ? Number(chapter.n) : null;
  if (chNum != null) {
    for (const fileName of mdFiles) {
      const m = /^(\d+)(?:-(.*))?\.md$/i.exec(fileName);
      if (m && parseInt(m[1], 10) === chNum) {
        return { file: fileName, fullPath: safeResolve(msDir, fileName) };
      }
    }
  }

  return null;
}

/**
 * Read a chapter's raw bytes from disk without altering a single byte.
 */
export async function readChapterBytes(msDir, chapter, dirEntries = null) {
  const found = await findChapterFileOnDisk(msDir, chapter, dirEntries);
  if (!found) {
    return {
      exists: false,
      file: chapter && typeof chapter.file === 'string' ? chapter.file : null,
      buf: Buffer.alloc(0),
      text: '',
      rev: EMPTY_REV,
    };
  }
  const buf = await fs.readFile(found.fullPath);
  return {
    exists: true,
    file: found.file,
    fullPath: found.fullPath,
    buf,
    text: buf.toString('utf8'),
    rev: hashBytes(buf),
  };
}
