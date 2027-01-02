import { computeShortTitle, displayBook } from '../book-title.mjs';
export { computeShortTitle };
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { safeResolve, ensureDir, atomicWriteFile, atomicWriteJson, readJsonIfExists } from '../fs-atomic.mjs';
import { httpReadError, isUnreadableFileError } from '../sync/unreadable.mjs';
import { httpError } from '../http.mjs';
import { wrote } from '../writers.mjs';
import { rememberFormerTitles } from '../memory/closed-names.mjs';
import { placeMarksIn } from './place-marks.mjs';
import {
  deterministicShelfStyle,
  inspectAndSanitizeImage,
  extractCoverEdgeColor,
  extractDominantSpineColor,
  hashCoverBuffer,
  inspectCoverOnDisk,
  isMetaSpineChosen,
  withWorkLock,
  mergePreservedUserMeta,
} from './common.mjs';

const HEX_COLOR_RE = /^#[0-9a-f]{6}$/i;
const SAFE_SEGMENT_RE = /^[a-z0-9][a-z0-9._-]*$/i;
const SHA256_HEX_RE = /^[0-9a-f]{64}$/i;
const UNKNOWN_TITLES = new Set(['', 'untitled', 'unknown']);
const UNKNOWN_AUTHORS = new Set(['', 'unknown', 'anonymous', 'anon']);

function assertSafeSegment(value, label) {
  if (
    typeof value !== 'string' ||
    !value ||
    value.length > 240 ||
    !SAFE_SEGMENT_RE.test(value) ||
    value.includes('..')
  ) {
    throw httpError(400, `Invalid ${label}.`);
  }
  return value;
}

async function safeReadDir(dirPath) {
  try {
    return await fs.readdir(dirPath, { withFileTypes: true });
  } catch (err) {
    if (err && err.code === 'ENOENT') return [];
    throw err;
  }
}

async function pathExists(targetPath) {
  try {
    await fs.access(targetPath);
    return true;
  } catch {
    return false;
  }
}

async function renameWithRetry(srcPath, destPath) {
  let lastErr = null;
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      wrote(srcPath, destPath);
      await fs.rename(srcPath, destPath);
      return;
    } catch (err) {
      lastErr = err;
      if (err && (err.code === 'EPERM' || err.code === 'EACCES' || err.code === 'EBUSY')) {
        await new Promise((r) => setTimeout(r, 25 * (attempt + 1)));
        continue;
      }
      throw err;
    }
  }
  throw lastErr;
}

export function normalizeForFingerprint(value) {
  return String(value || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

export function computeWorkFingerprint(title, author) {
  return `${normalizeForFingerprint(title)}::${normalizeForFingerprint(author)}`;
}

function normalizeFingerprintString(raw) {
  if (typeof raw !== 'string') return '';
  const sep = raw.indexOf('::');
  if (sep === -1) return '';
  return `${normalizeForFingerprint(raw.slice(0, sep))}::${normalizeForFingerprint(raw.slice(sep + 2))}`;
}

function isMeaningfulFingerprint(fp) {
  if (typeof fp !== 'string') return false;
  const sep = fp.indexOf('::');
  if (sep === -1) return false;
  const t = fp.slice(0, sep).trim();
  const a = fp.slice(sep + 2).trim();
  return !UNKNOWN_TITLES.has(t) && !UNKNOWN_AUTHORS.has(a);
}

export function computeAuthorSort(author) {
  const s = String(author || '').trim();
  if (!s) return 'Unknown';
  if (s.includes(',')) return s;
  const parts = s.split(/\s+/);
  return parts.length <= 1 ? s : `${parts[parts.length - 1]}, ${parts.slice(0, -1).join(' ')}`;
}

export function computeYearLabel(year) {
  if (year === null || year === undefined) return '';
  return year < 0 ? `${Math.abs(year)} BC` : String(year);
}

function normalizeStringList(value, pluralLabel, singularLabel) {
  if (!Array.isArray(value)) throw httpError(400, `${pluralLabel} must be an array of strings.`);
  const seen = new Set();
  const result = [];
  for (const item of value) {
    if (typeof item !== 'string') throw httpError(400, `Each ${singularLabel} must be a string.`);
    const trimmed = item.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    result.push(trimmed);
  }
  return result;
}

function parseNullableYear(value, label) {
  if (value === null) return null;
  if (typeof value !== 'number' || !Number.isFinite(value) || !Number.isInteger(value)) {
    throw httpError(400, `${label} must be a whole number or null.`);
  }
  if (value < -10000 || value > 9999) throw httpError(400, `${label} is out of range.`);
  return value;
}

function parseNonEmptyString(value, label) {
  if (typeof value !== 'string' || !value.trim()) {
    throw httpError(400, `${label} must be a non-empty string.`);
  }
  return value.trim();
}

function parseNullableString(value, label, emptyAs = null) {
  if (value === null) return emptyAs;
  if (typeof value !== 'string') throw httpError(400, `${label} must be a string or null.`);
  return value.trim() || emptyAs;
}

function resolveBookDir(archiveDir, workId) {
  const safeId = assertSafeSegment(workId, 'work id');
  const booksDir = safeResolve(archiveDir, 'books');
  const bookDir = safeResolve(booksDir, safeId);
  if (path.dirname(bookDir) !== booksDir) throw httpError(400, 'Invalid work id.');
  return { safeId, booksDir, bookDir };
}

async function scanBookMetas(archiveDir) {
  const booksDir = safeResolve(archiveDir, 'books');
  const entries = (await safeReadDir(booksDir))
    .filter((d) => d.isDirectory() && SAFE_SEGMENT_RE.test(d.name) && !d.name.includes('..'))
    .sort((a, b) => a.name.localeCompare(b.name, 'en'));

  const out = [];
  for (const entry of entries) {
    const bookDir = safeResolve(booksDir, entry.name);
    let meta = null;
    try {
      meta = await readJsonIfExists(safeResolve(bookDir, 'meta.json'), null);
    } catch {
      continue;
    }
    if (meta && typeof meta === 'object' && !Array.isArray(meta)) {
      out.push({ dirName: entry.name, bookDir, meta });
    }
  }
  return out;
}

const REQUIRED_STRINGS = [
  ['language', 'Language'],
  ['kind', 'Kind'],
  ['status', 'Status'],
  ['format', 'Format'],
];

const NULLABLE_STRINGS = [
  ['subtitle', 'Subtitle', ''],
  ['translator', 'Translator', null],
  ['originalLanguage', 'Original language', null],
  ['edition', 'Edition', ''],
  ['rights', 'Rights', ''],
  ['series', 'Series', null],
  ['publisher', 'Publisher', null],
  ['isbn', 'ISBN', null],
];

const STRING_LISTS = [
  ['subjects', 'Subjects', 'subject'],
  ['tags', 'Tags', 'tag'],
  ['collections', 'Collections', 'collection'],
];

/**
 * Update metadata in `<archive>/books/<workId>/meta.json` atomically.
 * Never modifies chapter text files or the person's notes.
 */
export async function updateWorkMeta(archiveDir, workId, patch, { userEdit = true } = {}) {
  const { safeId, bookDir } = resolveBookDir(archiveDir, workId);
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
    throw httpError(400, 'Metadata update must be a JSON object.');
  }

  return withWorkLock(path.resolve(bookDir), async () => {
    const metaPath = safeResolve(bookDir, 'meta.json');
    let existing = null;
    try {
      existing = await readJsonIfExists(metaPath, null);
    } catch (err) {
      if (isUnreadableFileError(err)) throw httpReadError(`books/${safeId}/meta.json`, err);
      throw httpError(400, 'Book details file is damaged and cannot be read.');
    }
    if (!existing || typeof existing !== 'object' || Array.isArray(existing)) {
      throw httpError(404, 'Work not found.');
    }
    if (patch.expected && typeof patch.expected === 'object' && !Array.isArray(patch.expected)) {
      for (const [k, exp] of Object.entries(patch.expected)) {
        const cur = existing[k];
        if (exp && typeof exp === 'object' && !Array.isArray(exp) && Array.isArray(exp.oneOf)) {
          const ok = exp.oneOf.some((cand) => String(cur ?? '') === String(cand ?? ''));
          if (!ok) throw httpError(409, 'Book details changed elsewhere.');
        } else if (Array.isArray(cur) || Array.isArray(exp)) {
          if (JSON.stringify(cur ?? []) !== JSON.stringify(exp ?? [])) throw httpError(409, 'Book details changed elsewhere.');
        } else if (String(cur ?? '') !== String(exp ?? '')) {
          throw httpError(409, 'Book details changed elsewhere.');
        }
      }
    }

    const has = (k) => Object.prototype.hasOwnProperty.call(patch, k) && patch[k] !== undefined;
    const next = { ...existing, id: existing.id || safeId };
    // Stored under `fieldEdits` (never `editedAt`, which mend-existing.mjs treats as an edited book text).
    const fieldEdits =
      existing.fieldEdits && typeof existing.fieldEdits === 'object' && !Array.isArray(existing.fieldEdits)
        ? { ...existing.fieldEdits }
        : {};
    const editStamp = new Date().toISOString();
    const markEdited = (k) => { if (userEdit) fieldEdits[k] = editStamp; };

    const canAutoSet = (k) => userEdit || !(fieldEdits[k] || (k === 'title' && existing.titleEdited) || (k === 'short' && existing.shortEdited));

    if (has('title') && canAutoSet('title')) {
      next.title = parseNonEmptyString(patch.title, 'Title');
      if (userEdit) next.titleEdited = true;
      markEdited('title');
    }
    if (has('short') && canAutoSet('short')) {
      if (userEdit) next.shortEdited = !!patch.short;
      next.short = parseNullableString(patch.short, 'Short title', null) || computeShortTitle(next.title);
      markEdited('short');
    } else if (has('title') && canAutoSet('title') && next.title !== existing.title && canAutoSet('short')) {
      next.short = computeShortTitle(next.title);
      markEdited('short');
    }

    if (has('author') && canAutoSet('author')) { next.author = parseNullableString(patch.author, 'Author', 'Unknown'); markEdited('author'); }
    if (has('authorSort') && canAutoSet('authorSort') && canAutoSet('author')) {
      next.authorSort =
        parseNullableString(patch.authorSort, 'Author sort name', null) || computeAuthorSort(next.author);
      markEdited('authorSort');
    } else if (has('author') && canAutoSet('author') && next.author !== existing.author && canAutoSet('authorSort')) {
      next.authorSort = computeAuthorSort(next.author);
      markEdited('authorSort');
    }

    if (has('year') && canAutoSet('year')) { next.year = parseNullableYear(patch.year, 'Year'); markEdited('year'); }
    if (has('yearLabel') && canAutoSet('yearLabel') && canAutoSet('year')) {
      next.yearLabel = parseNullableString(patch.yearLabel, 'Year label', '');
      markEdited('yearLabel');
    } else if (has('year') && canAutoSet('year') && next.year !== existing.year && canAutoSet('yearLabel')) {
      next.yearLabel = computeYearLabel(next.year);
      markEdited('yearLabel');
    }

    if (has('translationYear')) {
      next.translationYear = parseNullableYear(patch.translationYear, 'Translation year');
      markEdited('translationYear');
    }
    if (has('seriesIndex')) {
      if (patch.seriesIndex === null || patch.seriesIndex === '') {
        delete next.seriesIndex;
      } else if (typeof patch.seriesIndex !== 'number' || !Number.isFinite(patch.seriesIndex) || patch.seriesIndex < 0) {
        throw httpError(400, 'Series number must be a non-negative number or null.');
      } else {
        next.seriesIndex = patch.seriesIndex;
      }
      markEdited('seriesIndex');
    }
    for (const [key, label] of REQUIRED_STRINGS) {
      if (has(key)) { next[key] = parseNonEmptyString(patch[key], label); markEdited(key); }
    }
    for (const [key, label, emptyAs] of NULLABLE_STRINGS) {
      if (has(key)) { next[key] = parseNullableString(patch[key], label, emptyAs); markEdited(key); }
    }
    for (const [key, plural, singular] of STRING_LISTS) {
      if (has(key)) { next[key] = normalizeStringList(patch[key], plural, singular); markEdited(key); }
    }

    if (has('note')) {
      if (patch.note === null) next.note = '';
      else if (typeof patch.note !== 'string') throw httpError(400, 'Note must be a string or null.');
      else next.note = patch.note;
      markEdited('note');
    }
    if (has('description')) {
      if (patch.description === null) delete next.description;
      else if (typeof patch.description !== 'string') throw httpError(400, 'Description must be a string or null.');
      else if (patch.description.trim()) next.description = patch.description.trim();
      else delete next.description;
      markEdited('description');
    }
    const restoreArrivalSpine = async () => {
      delete next.spineColorEdited;
      delete next.chosenSpineColor;
      delete fieldEdits.spineColor;
      let came = typeof next.coverSpineColor === 'string' && HEX_COLOR_RE.test(next.coverSpineColor)
        ? next.coverSpineColor.toLowerCase()
        : null;
      if (!came) {
        const info = next.cover ? await inspectCoverOnDisk(bookDir, next.cover) : null;
        if (info?.decoded) next.coverEdgeColor = info.edgeColor;
        came = info?.edgeColor || deterministicShelfStyle(next.id, next.title, next.pages || 200).spineColor;
        next.coverSpineColor = came;
      }
      next.spineColor = came;
    };
    if (has('spineColor')) {
      if (patch.spineColor === null || patch.spineColor === '') {
        await restoreArrivalSpine();
      } else {
        if (typeof patch.spineColor !== 'string' || !HEX_COLOR_RE.test(patch.spineColor.trim())) {
          throw httpError(400, 'Spine color must be a six-digit hex value like #3d4c53.');
        }
        if (userEdit && !isMetaSpineChosen(existing) && !next.coverSpineColor && typeof existing.spineColor === 'string' && HEX_COLOR_RE.test(existing.spineColor)) {
          next.coverSpineColor = existing.spineColor.toLowerCase();
        }
        next.spineColor = patch.spineColor.trim().toLowerCase();
        if (userEdit) {
          next.spineColorEdited = true;
          next.chosenSpineColor = next.spineColor;
        }
        markEdited('spineColor');
      }
    }
    if (has('spineColorEdited') && patch.spineColorEdited === false) {
      await restoreArrivalSpine();
    }
    if (has('binding')) {
      if (patch.binding === null || patch.binding === '') {
        delete next.binding;
      } else if (patch.binding === 'picture' || patch.binding === 'cloth') {
        next.binding = patch.binding;
      } else {
        throw httpError(400, 'Binding must be picture or cloth.');
      }
      markEdited('binding');
    }
    if (has('quotable')) {
      if (typeof patch.quotable !== 'boolean') throw httpError(400, 'Quotable must be true or false.');
      next.quotable = patch.quotable;
      markEdited('quotable');
    }

    if (Object.keys(fieldEdits).length) next.fieldEdits = fieldEdits;
    else delete next.fieldEdits;
    next.fingerprint = computeWorkFingerprint(next.title, next.author);
    if (next.title !== existing.title || next.short !== existing.short) {
      await rememberFormerTitles(archiveDir, next.id, [existing.title, existing.short]).catch(() => {});
    }
    await atomicWriteJson(metaPath, next);
    const det = deterministicShelfStyle(next.id, next.title, next.pages || 200).spineColor;
    const outWork = displayBook(next);
    outWork.arrivalSpineColor = (typeof next.coverEdgeColor === 'string' && HEX_COLOR_RE.test(next.coverEdgeColor))
      ? next.coverEdgeColor.toLowerCase()
      : (typeof next.coverSpineColor === 'string' && HEX_COLOR_RE.test(next.coverSpineColor) ? next.coverSpineColor.toLowerCase() : det);
    return { work: outWork };
  });
}

const ALLOWED_COVER_EXTS = new Set(['.png', '.jpg', '.webp']);

async function moveExistingCoverToTrash(archiveDir, bookDir, safeId, existingCover) {
  const coverFile =
    typeof existingCover === 'string'
      ? existingCover
      : existingCover && typeof existingCover.file === 'string'
        ? existingCover.file
        : null;
  if (!coverFile || coverFile.includes('/') || coverFile.includes('\\')) return;
  const oldPath = safeResolve(bookDir, coverFile);
  if (!(await pathExists(oldPath))) return;

  const trashCoversDir = safeResolve(archiveDir, 'trash', 'covers');
  await ensureDir(trashCoversDir);
  const trashName = `${safeId.slice(0, 120)}-${Date.now()}-${crypto.randomBytes(2).toString('hex')}-${path.basename(coverFile)}`;
  await renameWithRetry(oldPath, safeResolve(trashCoversDir, trashName));
}

/**
 * Replace a work's cover with a PNG, JPEG, or WebP image (moving any previous cover to trash).
 */
export async function setWorkCover(archiveDir, workId, buffer) {
  const { safeId, bookDir } = resolveBookDir(archiveDir, workId);
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer || '');
  if (!buf.length) throw httpError(400, 'Cover image body is empty.');

  const checked = inspectAndSanitizeImage(buf);
  if (!checked || !ALLOWED_COVER_EXTS.has(checked.ext)) {
    throw httpError(400, 'Cover must be a PNG, JPEG, or WebP image.');
  }

  return withWorkLock(path.resolve(bookDir), async () => {
    const metaPath = safeResolve(bookDir, 'meta.json');
    let existing = null;
    try {
      existing = await readJsonIfExists(metaPath, null);
    } catch (err) {
      if (isUnreadableFileError(err)) throw httpReadError(`books/${safeId}/meta.json`, err);
      throw httpError(400, 'Book details file is damaged and cannot be read.');
    }
    if (!existing || typeof existing !== 'object' || Array.isArray(existing)) {
      throw httpError(404, 'Work not found.');
    }

    await moveExistingCoverToTrash(archiveDir, bookDir, safeId, existing.cover);

    const coverFile = `cover${checked.ext}`;
    await atomicWriteFile(safeResolve(bookDir, coverFile), checked.buffer);

    const coverHash = hashCoverBuffer(checked.buffer);
    const edge = extractCoverEdgeColor(checked.buffer, checked.ext);
    const det = deterministicShelfStyle(existing.id || safeId, existing.title || safeId, existing.pages || 200).spineColor;
    const arrival = edge.color || (edge.decoded ? det : (extractDominantSpineColor(checked.buffer, checked.ext) || det));
    const keepChosen = isMetaSpineChosen(existing);
    const next = {
      ...existing,
      id: existing.id || safeId,
      cover: {
        file: coverFile,
        width: checked.width ?? null,
        height: checked.height ?? null,
        hash: coverHash,
      },
      coverCustom: true,
      coverSpineColor: arrival,
      ...(!keepChosen ? { spineColor: arrival } : {}),
    };
    if (edge.decoded) next.coverEdgeColor = edge.color;
    else delete next.coverEdgeColor;
    if (!keepChosen) {
      delete next.spineColorEdited;
      delete next.chosenSpineColor;
    }
    await atomicWriteJson(metaPath, next);
    return { work: { ...next, arrivalSpineColor: edge.color || arrival } };
  });
}

/**
 * Remove a work's cover image, moving the picture to `<archive>/trash/covers/`.
 */
export async function deleteWorkCover(archiveDir, workId) {
  const { safeId, bookDir } = resolveBookDir(archiveDir, workId);

  return withWorkLock(path.resolve(bookDir), async () => {
    const metaPath = safeResolve(bookDir, 'meta.json');
    let existing = null;
    try {
      existing = await readJsonIfExists(metaPath, null);
    } catch (err) {
      if (isUnreadableFileError(err)) throw httpReadError(`books/${safeId}/meta.json`, err);
      throw httpError(400, 'Book details file is damaged and cannot be read.');
    }
    if (!existing || typeof existing !== 'object' || Array.isArray(existing)) {
      throw httpError(404, 'Work not found.');
    }

    await moveExistingCoverToTrash(archiveDir, bookDir, safeId, existing.cover);
    const next = { ...existing, id: existing.id || safeId };
    delete next.cover;
    delete next.coverCustom;
    delete next.coverEdgeColor;
    await atomicWriteJson(metaPath, next);
    return { work: next };
  });
}

function tallyList(countsMap, rawList) {
  if (!Array.isArray(rawList)) return;
  const seen = new Set();
  for (const item of rawList) {
    if (typeof item !== 'string') continue;
    const name = item.trim();
    if (!name || seen.has(name)) continue;
    seen.add(name);
    countsMap.set(name, (countsMap.get(name) || 0) + 1);
  }
}

/**
 * Scan all books and return sorted collections and tags with counts.
 */
export async function listCollectionsAndTags(archiveDir) {
  const collectionCounts = new Map();
  const tagCounts = new Map();
  for (const { meta } of await scanBookMetas(archiveDir)) {
    tallyList(collectionCounts, meta.collections);
    tallyList(tagCounts, meta.tags);
  }

  const byName = (a, b) =>
    a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }) || a.name.localeCompare(b.name, 'en');
  const toSorted = (m) => [...m.entries()].map(([name, count]) => ({ name, count })).sort(byName);
  return { collections: toSorted(collectionCounts), tags: toSorted(tagCounts) };
}

async function computeSourceFileSha256(bookDir) {
  const entries = await safeReadDir(bookDir);
  const src = entries.find((e) => e.isFile() && /^source(\.[^.]+)?$/i.test(e.name));
  if (!src) return null;
  try {
    return crypto.createHash('sha256').update(await fs.readFile(safeResolve(bookDir, src.name))).digest('hex');
  } catch {
    return null;
  }
}

/**
 * Scan books to detect an exact-file or same-title-author duplicate.
 */
export async function findDuplicateWork(archiveDir, { sourceHash, title, author, fingerprint } = {}) {
  const targetHash = typeof sourceHash === 'string' && sourceHash.trim() ? sourceHash.trim().toLowerCase() : null;
  let targetFp = '';
  if (typeof fingerprint === 'string' && fingerprint.includes('::')) {
    targetFp = normalizeFingerprintString(fingerprint);
  } else if (title !== undefined || author !== undefined) {
    targetFp = computeWorkFingerprint(title, author);
  }
  const checkFp = isMeaningfulFingerprint(targetFp);
  if (!targetHash && !checkFp) return null;

  let titleAuthorMatch = null;
  const canFallbackHash = targetHash !== null && SHA256_HEX_RE.test(targetHash);

  for (const { bookDir, meta } of await scanBookMetas(archiveDir)) {
    if (targetHash) {
      let existingHash =
        typeof meta.sourceHash === 'string' && meta.sourceHash.trim()
          ? meta.sourceHash.trim().toLowerCase()
          : null;
      if (!existingHash && canFallbackHash) existingHash = await computeSourceFileSha256(bookDir);
      if (existingHash && existingHash === targetHash) return { match: meta, reason: 'exact-file' };
    }
    if (checkFp && !titleAuthorMatch) {
      const existingFp =
        typeof meta.fingerprint === 'string' && meta.fingerprint.includes('::')
          ? normalizeFingerprintString(meta.fingerprint)
          : computeWorkFingerprint(meta.title, meta.author);
      if (isMeaningfulFingerprint(existingFp) && existingFp === targetFp) {
        titleAuthorMatch = { match: meta, reason: 'same-title-author' };
      }
    }
  }
  return titleAuthorMatch;
}

/**
 * Build an in-memory duplicate lookup index across all books currently in the archive
 * so multi-book queue runs do not re-read every meta.json on every book.
 */
export async function buildDuplicateWorkIndex(archiveDir) {
  const byHash = new Map();
  const byFp = new Map();
  const byQueueId = new Map();

  const indexMeta = (meta, fallbackHash = null) => {
    if (!meta || typeof meta !== 'object' || !meta.id) return;
    if (typeof meta.importQueueId === 'string' && meta.importQueueId.trim()) {
      byQueueId.set(meta.importQueueId.trim(), meta);
    }
    const h =
      typeof meta.sourceHash === 'string' && meta.sourceHash.trim()
        ? meta.sourceHash.trim().toLowerCase()
        : fallbackHash;
    if (h) byHash.set(h, meta);
    const fp =
      typeof meta.fingerprint === 'string' && meta.fingerprint.includes('::')
        ? normalizeFingerprintString(meta.fingerprint)
        : computeWorkFingerprint(meta.title, meta.author);
    if (isMeaningfulFingerprint(fp) && !byFp.has(fp)) {
      byFp.set(fp, meta);
    }
  };

  const scanned = await scanBookMetas(archiveDir);
  for (const { bookDir, meta } of scanned) {
    let fallbackHash = null;
    if (!(typeof meta.sourceHash === 'string' && meta.sourceHash.trim())) {
      fallbackHash = await computeSourceFileSha256(bookDir);
    }
    indexMeta(meta, fallbackHash);
  }

  return {
    dirCount: scanned.length,
    findByQueueId(queueId) {
      if (typeof queueId !== 'string' || !queueId.trim()) return null;
      return byQueueId.get(queueId.trim()) || null;
    },
    find({ sourceHash, title, author, fingerprint } = {}) {
      const targetHash =
        typeof sourceHash === 'string' && sourceHash.trim() ? sourceHash.trim().toLowerCase() : null;
      if (targetHash && byHash.has(targetHash)) {
        return { match: byHash.get(targetHash), reason: 'exact-file' };
      }
      let targetFp = '';
      if (typeof fingerprint === 'string' && fingerprint.includes('::')) {
        targetFp = normalizeFingerprintString(fingerprint);
      } else if (title !== undefined || author !== undefined) {
        targetFp = computeWorkFingerprint(title, author);
      }
      if (isMeaningfulFingerprint(targetFp) && byFp.has(targetFp)) {
        return { match: byFp.get(targetFp), reason: 'same-title-author' };
      }
      return null;
    },
    add(meta, { isNewDir = true } = {}) {
      if (!meta || typeof meta !== 'object' || !meta.id) return;
      indexMeta(meta);
      if (isNewDir) this.dirCount += 1;
    },
  };
}

/**
 * Move a work into `<archive>/trash/books/<trashId>` while leaving notes untouched.
 */
export async function trashWork(archiveDir, workId) {
  const { safeId, bookDir } = resolveBookDir(archiveDir, workId);

  // Stop any active OCR helper on this book before moving its folder to trash so handles release cleanly
  // and no background page write can recreate books/<workId>/ after deletion.
  const { stopWorkOcr } = await import('./ocr.mjs');
  await stopWorkOcr(archiveDir, safeId).catch(() => {});

  return withWorkLock(path.resolve(bookDir), async () => {
    let stat = null;
    try {
      stat = await fs.stat(bookDir);
    } catch {
      stat = null;
    }
    if (!stat || !stat.isDirectory()) throw httpError(404, 'Work not found.');

    let meta = null;
    try {
      meta = await readJsonIfExists(safeResolve(bookDir, 'meta.json'), null);
    } catch {
      meta = null;
    }

    const sourceHash =
      (meta && typeof meta.sourceHash === 'string' && meta.sourceHash.trim().toLowerCase()) ||
      (await computeSourceFileSha256(bookDir));

    const trashBooksDir = safeResolve(archiveDir, 'trash', 'books');
    await ensureDir(trashBooksDir);

    let trashId = '';
    let trashDir = '';
    const idPrefix = safeId.slice(0, 160);
    for (let attempt = 0; attempt < 8; attempt++) {
      trashId = `${idPrefix}-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
      trashDir = safeResolve(trashBooksDir, trashId);
      if (!(await pathExists(trashDir))) break;
    }

    const title = meta && typeof meta.title === 'string' && meta.title.trim() ? displayBook(meta).title.trim() : safeId;
    const author = meta && typeof meta.author === 'string' && meta.author.trim() ? meta.author.trim() : 'Unknown';
    const trashMeta = {
      id: trashId,
      originalId: safeId,
      title,
      author,
      ...(sourceHash ? { sourceHash } : {}),
      trashedAt: new Date().toISOString(),
      notesPreserved: true,
    };
    // Said in its folder before that goes: were the app to stop in between, the trash would not know of the book.
    const saidIn = safeResolve(bookDir, 'trash-meta.json');
    await atomicWriteJson(saidIn, trashMeta);

    const { closeWorkSourceStreams } = await import('../routes/pdf-source.mjs');
    const releaseSourceGuard = await closeWorkSourceStreams(archiveDir, safeId);
    try {
      await renameWithRetry(bookDir, trashDir);
    } catch (err) {
      await fs.unlink(saidIn).catch(() => {});
      throw err;
    } finally {
      releaseSourceGuard();
    }
    return { ok: true, id: trashId, workId: safeId, title, notesPreserved: true };
  });
}

/**
 * List all trashed books newest first.
 */
export async function listTrash(archiveDir) {
  const trashBooksDir = safeResolve(archiveDir, 'trash', 'books');
  const entries = (await safeReadDir(trashBooksDir)).filter(
    (d) => d.isDirectory() && SAFE_SEGMENT_RE.test(d.name) && !d.name.includes('..')
  );

  const items = [];
  for (const entry of entries) {
    let trashMeta = null;
    try {
      trashMeta = await readJsonIfExists(safeResolve(trashBooksDir, entry.name, 'trash-meta.json'), null);
    } catch {
      continue;
    }
    if (trashMeta && typeof trashMeta === 'object') {
      items.push({ ...trashMeta, id: trashMeta.id || entry.name });
      continue;
    }
    // An older version of the app could stop before it had written this down.
    const meta = await readJsonIfExists(safeResolve(trashBooksDir, entry.name, 'meta.json'), null).catch(() => null);
    const when = Number(/-(\d{13})-[0-9a-f]{4}$/.exec(entry.name)?.[1]);
    if (typeof meta?.id === 'string' && when) {
      items.push({ id: entry.name, originalId: meta.id, title: displayBook(meta).title || meta.id, author: meta.author || 'Unknown', trashedAt: new Date(when).toISOString(), notesPreserved: true });
    }
  }

  items.sort((a, b) => {
    const cmp = String(b.trashedAt || '').localeCompare(String(a.trashedAt || ''));
    return cmp || String(b.id || '').localeCompare(String(a.id || ''));
  });
  return { items };
}

function rewriteTextIdsForRenamedWork(ch, oldWorkId, newWorkId, fallbackIndex) {
  const oldPrefix = `t-${oldWorkId.replace(/^w-/, '')}-`;
  const newPrefix = `t-${newWorkId.replace(/^w-/, '')}-`;
  const oldTextId = typeof ch.id === 'string' && ch.id ? ch.id : `${oldPrefix}${ch.n ?? fallbackIndex}`;
  const newTextId = oldTextId.startsWith(oldPrefix)
    ? `${newPrefix}${oldTextId.slice(oldPrefix.length)}`
    : `${newPrefix}${ch.n ?? fallbackIndex}`;
  const swap = (ref) =>
    typeof ref === 'string' && ref.startsWith(`${oldTextId}:`) ? `${newTextId}${ref.slice(oldTextId.length)}` : ref;

  return {
    ...ch,
    id: newTextId,
    workId: newWorkId,
    blocks: Array.isArray(ch.blocks)
      ? ch.blocks.map((b) =>
          b && typeof b === 'object'
            ? {
                ...b,
                id: swap(b.id),
                ...(Array.isArray(b.fn) ? { fn: b.fn.map(swap) } : {}),
                ...(Array.isArray(b.refs)
                  ? { refs: b.refs.map((r) => (r && typeof r === 'object' ? { ...r, id: swap(r.id) } : r)) }
                  : {}),
              }
            : b
        )
      : ch.blocks,
    footnotes: Array.isArray(ch.footnotes)
      ? ch.footnotes.map((f) =>
          f && typeof f === 'object' ? { ...f, id: swap(f.id), block: swap(f.block) } : f
        )
      : ch.footnotes,
  };
}

function rewriteTocTree(nodes, textIdMap) {
  if (!Array.isArray(nodes)) return nodes;
  return nodes.map((n) => {
    if (!n || typeof n !== 'object') return n;
    const next = { ...n };
    if (typeof next.textId === 'string' && textIdMap.has(next.textId)) {
      next.textId = textIdMap.get(next.textId);
    }
    if (Array.isArray(next.children)) {
      next.children = rewriteTocTree(next.children, textIdMap);
    }
    return next;
  });
}

function mergeUniqueStringLists(primary, secondary) {
  const seen = new Set();
  const out = [];
  for (const list of [primary, secondary]) {
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      if (typeof item !== 'string') continue;
      const trimmed = item.trim();
      if (!trimmed || seen.has(trimmed)) continue;
      seen.add(trimmed);
      out.push(trimmed);
    }
  }
  return out;
}

function ocrDonePages(meta) {
  const ocr = meta?.ocr || meta?.ocrProgress || null;
  if (!ocr || typeof ocr !== 'object') return 0;
  const raw = ocr.done ?? ocr.pagesDone ?? (Array.isArray(ocr.completedPages) ? ocr.completedPages.length : 0);
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

const READING_STATUS_RANK = { unread: 0, reading: 1, finished: 2 };

async function copyCustomCoverFromDir(archiveDir, srcDir, srcMeta, destDir, destWorkId, destExistingCover) {
  const coverFile =
    typeof srcMeta?.cover === 'string'
      ? srcMeta.cover
      : srcMeta?.cover && typeof srcMeta.cover.file === 'string'
        ? srcMeta.cover.file
        : null;
  if (!coverFile || coverFile.includes('/') || coverFile.includes('\\')) return null;
  const srcCoverPath = safeResolve(srcDir, coverFile);
  if (!(await pathExists(srcCoverPath))) return null;
  const buf = await fs.readFile(srcCoverPath);
  const checked = inspectAndSanitizeImage(buf);
  if (!checked || !ALLOWED_COVER_EXTS.has(checked.ext)) return null;
  await moveExistingCoverToTrash(archiveDir, destDir, destWorkId, destExistingCover);
  const nextCoverFile = `cover${checked.ext}`;
  await atomicWriteFile(safeResolve(destDir, nextCoverFile), checked.buffer);
  return {
    file: nextCoverFile,
    width: checked.width ?? null,
    height: checked.height ?? null,
  };
}

async function mergeSameFileTrashedWork(archiveDir, safeTrashId, trashDir, trashedMeta, destDir, originalId) {
  const destMetaPath = safeResolve(destDir, 'meta.json');
  let activeMeta = null;
  try {
    activeMeta = await readJsonIfExists(destMetaPath, null);
  } catch {
    return null;
  }
  if (!activeMeta || typeof activeMeta !== 'object' || Array.isArray(activeMeta)) return null;
  if (!trashedMeta || typeof trashedMeta !== 'object' || Array.isArray(trashedMeta)) return null;

  const trashHash =
    (typeof trashedMeta.sourceHash === 'string' && trashedMeta.sourceHash.trim().toLowerCase()) ||
    (await computeSourceFileSha256(trashDir)) ||
    '';
  const activeHash =
    (typeof activeMeta.sourceHash === 'string' && activeMeta.sourceHash.trim().toLowerCase()) ||
    (await computeSourceFileSha256(destDir)) ||
    '';
  if (!trashHash || !activeHash || trashHash !== activeHash) return null;

  // Keep the trashed folder (its chapter text, OCR pages, details, and reading state match the person's
  // existing marks), unless the re-imported active copy has strictly more recognised OCR pages.
  const activeOcrPages = ocrDonePages(activeMeta);
  const trashedOcrPages = ocrDonePages(trashedMeta);
  const keepActiveFiles = activeOcrPages > trashedOcrPages;

  // Prepare the merged metadata in memory first so no file is modified before trash/replaced/ is ready.
  const merged = keepActiveFiles
    ? mergePreservedUserMeta(trashedMeta, activeMeta)
    : { ...trashedMeta };
  merged.id = originalId;

  merged.tags = mergeUniqueStringLists(trashedMeta.tags, activeMeta.tags);
  merged.collections = mergeUniqueStringLists(trashedMeta.collections, activeMeta.collections);
  merged.subjects = mergeUniqueStringLists(trashedMeta.subjects, activeMeta.subjects);
  merged.motifs = mergeUniqueStringLists(trashedMeta.motifs, activeMeta.motifs);

  const tNote = typeof trashedMeta.note === 'string' ? trashedMeta.note : '';
  const aNote = typeof activeMeta.note === 'string' ? activeMeta.note : '';
  // One that has the other in it already was made here, before the app stopped.
  const has = (one, other) => `\n\n${one.trim()}\n\n`.includes(`\n\n${other.trim()}\n\n`);
  if (aNote.trim() && has(tNote, aNote)) {
    merged.note = tNote;
  } else if (tNote.trim() && has(aNote, tNote)) {
    merged.note = aNote;
  } else if (tNote.trim() && aNote.trim()) {
    merged.note = `${tNote.trimEnd()}\n\n${aNote.trimStart()}`;
  } else if (!tNote.trim() && aNote.trim()) {
    merged.note = aNote;
  } else if (tNote.trim()) {
    merged.note = tNote;
  }

  const optionalScalars = [
    'subtitle',
    'translator',
    'translationYear',
    'originalLanguage',
    'edition',
    'rights',
    'series',
    'seriesIndex',
    'publisher',
    'isbn',
    'binding',
    'year',
    'yearLabel',
  ];
  for (const key of optionalScalars) {
    const curVal = merged[key];
    const activeVal = activeMeta[key];
    const curEmpty = curVal === undefined || curVal === null || curVal === '';
    const activePresent = activeVal !== undefined && activeVal !== null && activeVal !== '';
    if (curEmpty && activePresent) merged[key] = activeVal;
  }

  // Keep the person's newer metadata edits made on the re-imported active copy while preserving older edits on the trashed copy.
  const tEdited = trashedMeta.fieldEdits && typeof trashedMeta.fieldEdits === 'object' ? trashedMeta.fieldEdits : {};
  const aEdited = activeMeta.fieldEdits && typeof activeMeta.fieldEdits === 'object' ? activeMeta.fieldEdits : {};
  const mergedEdited = { ...tEdited };
  const editableScalars = [
    'title', 'short', 'author', 'authorSort', 'language', 'description', 'spineColor',
    ...optionalScalars,
  ];
  for (const key of editableScalars) {
    const tAt = typeof tEdited[key] === 'string' ? tEdited[key] : '';
    const aAt = typeof aEdited[key] === 'string' ? aEdited[key] : '';
    const preferActive =
      (aAt && (!tAt || aAt >= tAt)) ||
      (!tAt && !aAt && key === 'title' && activeMeta.titleEdited === true && !trashedMeta.titleEdited) ||
      (!tAt && !aAt && key === 'short' && activeMeta.shortEdited === true && !trashedMeta.shortEdited);
    if (preferActive) {
      if (Object.prototype.hasOwnProperty.call(activeMeta, key) && activeMeta[key] !== undefined) {
        merged[key] = activeMeta[key];
      } else {
        delete merged[key];
      }
      if (key === 'title') {
        if (activeMeta.titleEdited) merged.titleEdited = true;
        if (!tEdited.short && !aEdited.short && activeMeta.short) merged.short = activeMeta.short;
      }
      if (key === 'short' && activeMeta.shortEdited) merged.shortEdited = true;
      if (key === 'author' && !tEdited.authorSort && !aEdited.authorSort && activeMeta.authorSort) {
        merged.authorSort = activeMeta.authorSort;
      }
      if (key === 'year' && !tEdited.yearLabel && !aEdited.yearLabel && activeMeta.yearLabel !== undefined) {
        merged.yearLabel = activeMeta.yearLabel;
      }
      if (aAt) mergedEdited[key] = aAt;
    } else if (tAt) {
      mergedEdited[key] = tAt;
    }
  }
  for (const [key, val] of Object.entries(aEdited)) {
    if (typeof val === 'string' && (!mergedEdited[key] || val > mergedEdited[key])) {
      mergedEdited[key] = val;
    }
  }
  if (Object.keys(mergedEdited).length) merged.fieldEdits = mergedEdited;

  if (activeMeta.quotable === false || trashedMeta.quotable === false) {
    merged.quotable = false;
  }

  // Carry forward higher reading progress if the person also read on the re-imported copy.
  if (typeof trashedMeta.timesRead === 'number' || typeof activeMeta.timesRead === 'number') {
    merged.timesRead = Math.max(Number(trashedMeta.timesRead) || 0, Number(activeMeta.timesRead) || 0);
  }
  if (typeof trashedMeta.progress === 'number' || typeof activeMeta.progress === 'number') {
    merged.progress = Math.max(Number(trashedMeta.progress) || 0, Number(activeMeta.progress) || 0);
  }
  const tRank = READING_STATUS_RANK[trashedMeta.status];
  const aRank = READING_STATUS_RANK[activeMeta.status];
  if (tRank !== undefined && aRank !== undefined && aRank > tRank) {
    merged.status = activeMeta.status;
  }
  if (typeof activeMeta.lastOpened === 'string' && activeMeta.lastOpened) {
    if (!merged.lastOpened || activeMeta.lastOpened > String(merged.lastOpened)) {
      merged.lastOpened = activeMeta.lastOpened;
    }
  }

  // Preserve the archive's `trash/replaced/` folder (included in backups, hidden from GET /api/trash).
  // Validate/create this folder BEFORE moving or writing anything so a failure leaves disk untouched.
  const trashReplacedDir = safeResolve(archiveDir, 'trash', 'replaced');
  await ensureDir(trashReplacedDir);
  const replacedStamp = `${originalId.slice(0, 120)}-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
  const replacedDir = safeResolve(trashReplacedDir, `restore-${replacedStamp}`);
  merged.fingerprint = computeWorkFingerprint(merged.title, merged.author);

  if (keepActiveFiles) {
    // Active folder stays at books/<originalId>, and has what you said of both before the other is put away.
    if (trashedMeta.coverCustom === true && !activeMeta.coverCustom) {
      const copied = await copyCustomCoverFromDir(
        archiveDir,
        trashDir,
        trashedMeta,
        destDir,
        originalId,
        activeMeta.cover
      );
      if (copied) {
        merged.cover = copied;
        merged.coverCustom = true;
      }
    } else if (activeMeta.coverCustom === true) {
      merged.cover = activeMeta.cover;
      merged.coverCustom = true;
      if (typeof activeMeta.spineColor === 'string' && HEX_COLOR_RE.test(activeMeta.spineColor.trim())) {
        merged.spineColor = activeMeta.spineColor.trim().toLowerCase();
      }
    } else {
      merged.cover = activeMeta.cover;
      delete merged.coverCustom;
    }
    await atomicWriteJson(destMetaPath, merged);
    await renameWithRetry(trashDir, replacedDir);
  } else {
    // Make the trashed folder the active book again, setting the fresh re-import aside in trash/replaced/.
    // Carry over a newer custom cover edited on the active copy before putting the active copy aside.
    if (activeMeta.coverCustom === true && !trashedMeta.coverCustom) {
      const copied = await copyCustomCoverFromDir(
        archiveDir,
        destDir,
        activeMeta,
        trashDir,
        originalId,
        trashedMeta.cover
      );
      if (copied) {
        merged.cover = copied;
        merged.coverCustom = true;
      }
    }
    // What you said of that one is in it before: the app may stop at any moment.
    await atomicWriteJson(safeResolve(trashDir, 'meta.json'), merged);
    await renameWithRetry(destDir, replacedDir);
    try {
      await renameWithRetry(trashDir, destDir);
    } catch (err) {
      await renameWithRetry(replacedDir, destDir).catch(() => {});
      throw err;
    }
    await fs.unlink(safeResolve(destDir, 'trash-meta.json')).catch((e) => {
      if (!e || e.code !== 'ENOENT') throw e;
    });
    if (!trashedMeta.coverCustom && activeMeta.coverCustom === true) {
      const copied = await copyCustomCoverFromDir(
        archiveDir,
        replacedDir,
        activeMeta,
        destDir,
        originalId,
        trashedMeta.cover
      );
      if (copied) {
        merged.cover = copied;
        merged.coverCustom = true;
        if (typeof activeMeta.spineColor === 'string' && HEX_COLOR_RE.test(activeMeta.spineColor.trim())) {
          merged.spineColor = activeMeta.spineColor.trim().toLowerCase();
        }
        await atomicWriteJson(destMetaPath, merged);
      }
    }
  }
  return { ok: true, work: merged, merged: true };
}

/**
 * Restore a trashed work back into `<archive>/books/`.
 */
export async function restoreWork(archiveDir, trashId) {
  const safeTrashId = assertSafeSegment(trashId, 'trash id');
  const trashBooksDir = safeResolve(archiveDir, 'trash', 'books');
  const trashDir = safeResolve(trashBooksDir, safeTrashId);
  if (path.dirname(trashDir) !== trashBooksDir) throw httpError(400, 'Invalid trash id.');

  let trashMeta = null;
  try {
    trashMeta = await readJsonIfExists(safeResolve(trashDir, 'trash-meta.json'), null);
  } catch {
    trashMeta = null;
  }
  let existingMeta = null;
  try {
    existingMeta = await readJsonIfExists(safeResolve(trashDir, 'meta.json'), null);
  } catch {
    existingMeta = null;
  }
  if (!trashMeta && !existingMeta) throw httpError(404, 'Trashed work not found.');

  const rawOriginalId =
    (trashMeta && typeof trashMeta.originalId === 'string' && trashMeta.originalId) ||
    (existingMeta && typeof existingMeta.id === 'string' && existingMeta.id) ||
    '';
  const originalId = assertSafeSegment(rawOriginalId, 'original work id');

  const booksDir = safeResolve(archiveDir, 'books');
  await ensureDir(booksDir);

  let targetWorkId = originalId;
  let destDir = safeResolve(booksDir, targetWorkId);
  let renamed = false;
  if (await pathExists(destDir)) {
    const { stopWorkOcr } = await import('./ocr.mjs');
    await stopWorkOcr(archiveDir, originalId).catch(() => {});

    const mergedResult = await withWorkLock(path.resolve(destDir), async () => {
      if (!(await pathExists(trashDir))) throw httpError(404, 'Trashed work not found.');
      if (!(await pathExists(destDir))) return null;
      const trashMetaForMerge = existingMeta && typeof existingMeta === 'object'
        ? {
            ...existingMeta,
            ...(typeof trashMeta?.sourceHash === 'string' && !existingMeta.sourceHash
              ? { sourceHash: trashMeta.sourceHash }
              : {}),
          }
        : null;
      return mergeSameFileTrashedWork(archiveDir, safeTrashId, trashDir, trashMetaForMerge, destDir, originalId);
    });
    if (mergedResult) { await placeMarksIn(archiveDir, originalId).catch(() => {}); return mergedResult; } // its chapters may be those from before it was read in again

    if (await pathExists(destDir)) {
      renamed = true;
      let n = 1;
      while (await pathExists(safeResolve(booksDir, `${originalId}-restored-${n}`))) n += 1;
      targetWorkId = `${originalId}-restored-${n}`;
      destDir = safeResolve(booksDir, targetWorkId);
    }
  }

  await renameWithRetry(trashDir, destDir);
  await fs.unlink(safeResolve(destDir, 'trash-meta.json')).catch((e) => {
    if (!e || e.code !== 'ENOENT') throw e;
  });

  const destMetaPath = safeResolve(destDir, 'meta.json');
  let restoredMeta = null;
  try {
    restoredMeta = await readJsonIfExists(destMetaPath, null);
  } catch {
    restoredMeta = null;
  }
  restoredMeta = restoredMeta && typeof restoredMeta === 'object' ? restoredMeta : { id: targetWorkId };

  if (renamed) {
    const textDir = safeResolve(destDir, 'text');
    const textFiles = (await safeReadDir(textDir))
      .filter((d) => d.isFile() && d.name.toLowerCase().endsWith('.json'))
      .sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }));

    const updatedTextIds = [];
    const textIdMap = new Map();
    for (let i = 0; i < textFiles.length; i++) {
      const filePath = safeResolve(textDir, textFiles[i].name);
      const ch = await readJsonIfExists(filePath, null);
      if (!ch || typeof ch !== 'object') continue;
      const oldTextId = ch.id;
      const updated = rewriteTextIdsForRenamedWork(ch, originalId, targetWorkId, i + 1);
      if (typeof oldTextId === 'string' && oldTextId) textIdMap.set(oldTextId, updated.id);
      await atomicWriteJson(filePath, updated);
      updatedTextIds.push(updated.id);
    }
    const { moved: _of, ...about } = restoredMeta; // where the paragraphs of the other went: here all have new names
    restoredMeta = {
      ...about,
      id: targetWorkId,
      textIds: updatedTextIds,
      ...(typeof restoredMeta.startTextId === 'string' && textIdMap.has(restoredMeta.startTextId)
        ? { startTextId: textIdMap.get(restoredMeta.startTextId) }
        : {}),
      ...(Array.isArray(restoredMeta.toc) ? { toc: rewriteTocTree(restoredMeta.toc, textIdMap) } : {}),
      ...(Array.isArray(restoredMeta.anchorTexts) ? { anchorTexts: updatedTextIds } : {}),
      ...(Array.isArray(restoredMeta.addedLater?.texts) ? { addedLater: { ...restoredMeta.addedLater, texts: restoredMeta.addedLater.texts.map((t) => ({ ...t, id: textIdMap.get(t.id) || t.id })) } } : {}),
    };
    await atomicWriteJson(destMetaPath, restoredMeta);
  }

  if (!renamed) await placeMarksIn(archiveDir, targetWorkId).catch(() => {});
  return { ok: true, work: displayBook(restoredMeta) };
}
