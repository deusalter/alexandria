import fs from 'node:fs/promises';
import path from 'node:path';
import { contentRevision, moveToTrash, safeResolve } from '../fs-atomic.mjs';
import { httpError } from '../http.mjs';
import { archiveQueueKey, enqueueWrite } from '../writes.mjs';
import { joinShared } from './shared-numbers.mjs';
import { listTrashedChapterNs, listTrashedChapterRevs } from './trash.mjs';
import { detectCloudPlaceholder, isSyncTempFile } from '../sync/names.mjs';
import { copyOfChapter, isKeptFromObsidian } from '../sync/pages.mjs';
import { wordsIn } from '../../ui/studio/count.js';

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

export function assertValidUnicode(str, label = 'Text') {
  if (typeof str === 'string' && !str.isWellFormed()) {
    throw httpError(400, `${label} contains invalid Unicode (lone surrogate).`);
  }
}

/** The highest chapter number that a `manuscript.json` knows to have been given out. A count that no chapter can have was once taken from a date. */
export function lastNumberIn(meta) {
  let last = Number.isInteger(meta?.nextN) && meta.nextN >= 1 && meta.nextN <= MAX_CHAPTER_N ? meta.nextN - 1 : 0;
  for (const ch of Array.isArray(meta?.chapters) ? meta.chapters : []) {
    if (ch && Number.isInteger(Number(ch.n)) && Number(ch.n) > last) last = Number(ch.n);
  }
  return last;
}

/**
 * The bytes of a file as they go back in the place of `now`. An older `manuscript.json` knows nothing of the chapters that
 * came after it, so its `nextN` stays where it is now, and no new chapter gets the number of one of them. Nor does it know
 * which numbers were shared since, and what is closed to agents by that stays closed.
 */
export function asPutBack(relPath, older, now) {
  if (!now || !/^manuscripts\/[^/]+\/manuscript\.json$/i.test(relPath)) return older;
  try {
    const meta = JSON.parse(older.toString('utf8'));
    const current = JSON.parse(now.toString('utf8'));
    if (!meta || typeof meta !== 'object') return older;
    const last = Math.max(lastNumberIn(current), lastNumberIn(meta)), shared = joinShared(meta.shared, current?.shared);
    if (last === lastNumberIn(meta) && JSON.stringify(shared) === JSON.stringify(joinShared(meta.shared))) return older;
    return Buffer.from(`${JSON.stringify({ ...meta, nextN: last + 1, ...(Object.keys(shared).length ? { shared } : {}) }, null, 2)}\n`, 'utf8');
  } catch {
    return older;
  }
}

/** Whether the app itself would give a draft's folder this name. A person may put any other folder beside them. */
export const isManuscriptId = (msId) => typeof msId === 'string' && /^ms-[a-z0-9-]+$/i.test(msId);

export function assertManuscriptId(msId) {
  if (!isManuscriptId(msId)) throw httpError(400, 'Invalid manuscript id.');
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
  return enqueueWrite(archiveQueueKey(archiveDir, `manuscript::${msId}`), fn);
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
 * In-memory stat cache (`fullPath -> { mtimeNs, ctimeNs, size, ino, rev, words }`)
 * so untouched chapters on large manuscripts avoid re-reading disk unless modified.
 */
const statRevCache = new Map();

function statCacheKey(fullPath) {
  const resolved = path.resolve(fullPath);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

export async function cacheChapterStat(fullPath, rev, words) {
  try {
    const st = await fs.stat(fullPath, { bigint: true });
    statRevCache.set(statCacheKey(fullPath), {
      mtimeNs: st.mtimeNs,
      ctimeNs: st.ctimeNs,
      size: st.size,
      ino: st.ino,
      rev,
      words,
    });
  } catch {
    statRevCache.delete(statCacheKey(fullPath));
  }
}

/**
 * Return fresh `{ rev, words }` for an untouched chapter, using high-resolution stat
 * metadata to skip re-reading unchanged files while immediately catching external edits
 * or `PUT /chapters/:n` updates.
 */
export async function readChapterRevFresh(msDir, chapter) {
  const declaredFile = chapter && typeof chapter.file === 'string' && chapter.file ? chapter.file : null;
  if (declaredFile) {
    const fullPath = safeResolve(msDir, declaredFile);
    try {
      const st = await fs.stat(fullPath, { bigint: true });
      if (st.isFile()) {
        const cached = statRevCache.get(statCacheKey(fullPath));
        if (
          cached &&
          cached.mtimeNs === st.mtimeNs &&
          cached.ctimeNs === st.ctimeNs &&
          cached.size === st.size &&
          cached.ino === st.ino &&
          typeof chapter.rev === 'string' &&
          chapter.rev === cached.rev
        ) {
          return { rev: cached.rev, words: cached.words, file: declaredFile, exists: true };
        }
        const buf = await fs.readFile(fullPath);
        const rev = hashBytes(buf);
        const words = wordsIn(buf.toString('utf8'));
        statRevCache.set(statCacheKey(fullPath), {
          mtimeNs: st.mtimeNs,
          ctimeNs: st.ctimeNs,
          size: st.size,
          ino: st.ino,
          rev,
          words,
        });
        return { rev, words, file: declaredFile, exists: true };
      }
    } catch (err) {
      if (!err || err.code !== 'ENOENT') throw err;
    }
  }

  const read = await readChapterBytes(msDir, chapter);
  const words = wordsIn(read.text);
  if (read.exists && read.fullPath) {
    await cacheChapterStat(read.fullPath, read.rev, words);
  }
  return { rev: read.rev, words, file: read.file, exists: read.exists };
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
      if (m && parseInt(m[1], 10) === chNum && !isKeptFromObsidian(fileName)) {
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

/**
 * List every numeric chapter prefix `<nn>` found among `.md` files in `msDir`.
 */
export async function listDiskChapterNs(msDir, dirEntries = null) {
  const entries = dirEntries || (await listDirSafe(msDir));
  const ns = new Set();
  for (const d of entries) {
    if (!d.isFile() || !d.name.toLowerCase().endsWith('.md')) continue;
    const n = numberInName(d.name);
    if (n !== null) ns.add(n);
  }
  return ns;
}

/** The number at the front of a chapter's file, as the app writes it there, or null. More than three digits are a year or a date. */
export function numberInName(fileName) {
  const m = /^(\d{1,3})(?:-.*)?\.md$/i.exec(fileName);
  return m && Number(m[1]) >= 1 ? Number(m[1]) : null;
}

/** What the name of a file added by hand says: its number, if it begins with one, and the title in the rest. */
export function readChapterName(fileName) {
  const whole = fileName.replace(/\.md$/i, '');
  const m = /^(\d{1,3})(?:[\s._-]+(.*))?$/.exec(whole);   // more digits are a date or a year
  const n = m && Number(m[1]) >= 1 ? Number(m[1]) : null;
  const said = (n === null ? whole : m[2] || '').trim(), rest = said.replace(/_+/g, ' ');
  const typed = /[\s\p{Lu}]/u.test(said);   // typed as a title, not as a file's name
  const title = typed || /^[\d\s.-]+$/.test(rest) ? rest : rest.replace(/-+/g, ' ').replace(/(^|\s)(\p{Ll})/gu, (_, a, b) => a + b.toUpperCase());
  return { n, title: title.trim() };
}

/**
 * Discover `.md` files in `msDir` that are not listed in `manuscript.json` and
 * distinguish hand-added writing from leftovers of an interrupted save:
 * - A file named as the app names them, whose `n` is already listed under another filename, is a leftover.
 * - A file whose exact bytes already stand in `<archive>/.trash/` for this manuscript is a leftover.
 * - `README.md` is about the folder and is left alone.
 * - Anything else is somebody's writing and is returned in natural order, whatever its name. A file with no number,
 *   or with one that is taken, gets the next free number.
 */
export async function discoverUnlistedChapters(
  archiveDir,
  msId,
  msDir,
  declaredChapters,
  usedMdFiles,
  mdFiles,
  nextNHint = 1
) {
  const declaredNs = new Set();
  const usedFileNamesNfc = new Set();
  for (const ch of declaredChapters) {
    if (ch && Number.isInteger(Number(ch.n))) declaredNs.add(Number(ch.n));
  }
  for (const f of usedMdFiles) {
    usedFileNamesNfc.add(f.normalize('NFC'));
  }

  const candidates = [];
  for (const fileName of mdFiles) {
    if (usedMdFiles.has(fileName) || usedFileNamesNfc.has(fileName.normalize('NFC'))) continue;
    if (/^readme\.md$/i.test(fileName)) continue;
    if (isSyncTempFile(fileName) || detectCloudPlaceholder(fileName)) continue;
    if (copyOfChapter(fileName, mdFiles) !== null) continue;
    if (declaredNs.has(numberInName(fileName)) && !isKeptFromObsidian(fileName)) {
      // Leftover from an interrupted rename: this chapter number is already listed under another file.
      continue;
    }
    // A chapter kept from Obsidian has the number of one that is gone, and may come back.
    candidates.push({ fileName, ...readChapterName(fileName), ...(isKeptFromObsidian(fileName) ? { n: null } : {}) });
  }

  if (candidates.length === 0) return [];

  const trashedRevs = await listTrashedChapterRevs(archiveDir, msId);
  // Files that say their number come first, so that one without a number never takes it from them.
  const usedNums = new Set(declaredNs);
  const nOf = new Map();
  for (const c of candidates) {
    if (c.n === null || usedNums.has(c.n)) continue;
    usedNums.add(c.n);
    nOf.set(c.fileName, c.n);
  }
  let nextFree = Math.max(nextNHint <= MAX_CHAPTER_N ? nextNHint : 1, 1, ...[...usedNums, ...(await listTrashedChapterNs(archiveDir, msId))].map((n) => n + 1));
  const discovered = [];

  for (const { fileName, title: named } of candidates) {
    const fullPath = safeResolve(msDir, fileName);
    let buf;
    try {
      buf = await fs.readFile(fullPath);
    } catch (err) {
      if (err && err.code === 'ENOENT') continue;
      throw err;
    }
    const rev = hashBytes(buf);
    if (trashedRevs.has(rev)) {
      // Leftover whose exact bytes already stand in `.trash/`.
      continue;
    }

    const n = nOf.get(fileName) ?? nextFree++;
    if (n > MAX_CHAPTER_N) continue;
    const title = named || `Chapter ${n}`;
    const text = buf.toString('utf8');

    discovered.push({
      n,
      nn: formatChapterKey(n),
      id: formatChapterId(msId, n),
      file: fileName,
      fullPath,
      title,
      buf,
      text,
      rev,
      words: wordsIn(text),
    });
  }

  return discovered;
}

/** Which file a chapter has: `chapters` are those of the draft now, and `give` tells of a name that one gets. */
export function fileOwners(chapters) {
  const key = (name) => name.normalize('NFC').toLowerCase(), owners = new Map();
  for (const c of chapters) if (typeof c?.file === 'string' && c.file && !owners.has(key(c.file))) owners.set(key(c.file), Number(c.n));
  return { give: (name, n) => owners.set(key(name), Number(n)), another: (name, n) => (owners.get(key(name)) ?? Number(n)) !== Number(n) };
}

/**
 * The name for the file of a chapter: what its title says (`wanted`), unless a file of yours has that name, or another chapter
 * (`theirs`), whatever is in it. Then the chapter keeps its own until that one is gone. What an interrupted save left under the
 * name has the chapter's words, those it had or those it gets now (`next`), and is not in the way. One that comes back has none
 * now: it gets the one it had then (`had`), or, when that is taken too, one with a number behind.
 */
export async function chapterNameBeside(msDir, wanted, own, { next = null, had = null, theirs = () => false } = {}) {
  const read = (name) => fs.readFile(safeResolve(msDir, name)).catch((err) => {
    if (err?.code === 'ENOENT') return null;
    throw err;
  });
  if (own && !theirs(own)) {
    if (isSameFileName(own, wanted)) return wanted;
    if (theirs(wanted)) return own;
    const there = await read(wanted);
    if (!there || next?.equals(there)) return wanted;
    const mine = await read(own);
    return !mine || there.equals(mine) ? wanted : own;
  }
  const free = async (name) => {
    if (theirs(name)) return false;
    const there = await read(name);
    return !there || Boolean(next?.equals(there));
  };
  if (!own && !had && !theirs(wanted)) return wanted;
  if (await free(wanted)) return wanted;
  if (had && await free(had)) return had;
  for (let i = 2; ; i++) {
    const name = wanted.replace(/\.md$/i, `-${i}.md`);
    if (await free(name)) return name;
  }
}

/**
 * Before writing to `targetPath`, if a file already exists there that is NOT the
 * expected `accountedFile`, move that unaccounted file to `<archive>/.trash/` first
 * so nobody's writing is ever overwritten.
 */
export async function trashUnaccountedFileAtTarget(archiveDir, msDir, targetFile, accountedFile = null) {
  if (accountedFile && isSameFileName(accountedFile, targetFile)) {
    return null;
  }
  const targetPath = safeResolve(msDir, targetFile);
  try {
    const st = await fs.stat(targetPath);
    if (!st.isFile()) return null;
  } catch (err) {
    if (err && err.code === 'ENOENT') return null;
    throw err;
  }
  return moveToTrash(archiveDir, targetPath);
}

/**
 * The chapters of a draft as the Studio shows them, in the order of the book: `[{ id, n, title, file }]`. First those that
 * `manuscript.json` names (`file` is null when it is missing), then the files that you put there yourself.
 */
export async function chapterFilesOf(archiveDir, msId, meta) {
  const msDir = safeResolve(archiveDir, 'manuscripts', msId);
  const entries = await listDirSafe(msDir);
  const mdFiles = entries.filter((d) => d.isFile() && d.name.toLowerCase().endsWith('.md')).map((d) => d.name)
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }));
  const used = new Set();
  const chapters = [];
  for (const ch of Array.isArray(meta?.chapters) ? meta.chapters : []) {
    if (!ch || typeof ch !== 'object') continue;
    const found = await findChapterFileOnDisk(msDir, ch, entries);
    if (found) used.add(found.file);
    const n = Number(ch.n) >= 1 ? Number(ch.n) : null;
    chapters.push({ id: ch.id || (Number.isInteger(n) ? formatChapterId(msId, n) : null), n, title: ch.title || '', file: found?.file || null });
  }
  const own = await discoverUnlistedChapters(archiveDir, msId, msDir, chapters, used, mdFiles, typeof meta?.nextN === 'number' ? meta.nextN : 1);
  return [...chapters, ...own.map(({ id, n, title, file }) => ({ id, n, title, file }))];
}
