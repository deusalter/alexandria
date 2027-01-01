import { formerFiles } from './former-files.mjs';
import { acknowledgeLocalFileChange } from '../sync/identical-hold.mjs';
import fs from 'node:fs/promises';
import {
  atomicWriteFile,
  atomicWriteJson,
  copyToTrash,
  moveToTrash,
  readJsonIfExists,
  renameWithRetry,
  renameLetters,
  safeResolve,
  todayIso,
} from '../fs-atomic.mjs';
import { httpError } from '../http.mjs';
import { rememberFormerTitles } from '../memory/closed-names.mjs';
import {
  assertManuscriptId,
  assertPlainObject,
  assertValidUnicode,
  assertVersionId,
  cacheChapterStat,
  chapterFileName,
  chapterNameBeside,
  discoverUnlistedChapters,
  EMPTY_REV,
  fileOwners,
  findChapterFileOnDisk,
  formatChapterId,
  formatChapterKey,
  hashBytes,
  isManuscriptId,
  isSameFileName,
  listDirSafe,
  lastNumberIn,
  listDiskChapterNs,
  manuscriptDir,
  manuscriptMetaPath,
  manuscriptUndoPath,
  MAX_UNDO_BYTES,
  parseChapterN,
  readChapterBytes,
  readChapterName,
  readChapterRevFresh,
  trashUnaccountedFileAtTarget,
  withManuscriptLock,
} from './paths.mjs';
import {
  findLatestTrashedChapter,
  listTrashedChapterNs,
  trashChapterFile,
} from './trash.mjs';
import { syncPlansForChapters } from './chapter-ties.mjs';
import { isDay, noteWriting, readCame } from './days.mjs';
import { wordsIn } from '../../ui/studio/count.js';
import { copyOfChapter, isKeptFromObsidian } from '../sync/pages.mjs';
import {
  closeAsIn,
  createVersionSnapshot,
  deriveOrderFromMeta,
  getLastSaveTime,
  LARGE_DELETE_WORDS,
  loadVersionFull,
  recordSaveTime,
  SITTING_GAP_MS,
  takesMuch,
} from './versions.mjs';
import { isObsidianImportRunning } from '../notes/obsidian-state.mjs';

const ALLOWED_PATCH_KEYS = new Set([
  'title',
  'byline',
  'targetWords',
  'dayTarget',
  'targetDate',
  'style',
  'stage',
  'beside',
]);

const MAX_BESIDE_BYTES = 64 * 1024;

function naturalSort(a, b) {
  return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' });
}

function listMdFileNames(dirEntries) {
  return dirEntries
    .filter((d) => d.isFile() && d.name.toLowerCase().endsWith('.md'))
    .map((d) => d.name)
    .sort(naturalSort);
}

function parseChapterMap(rawMap, label, { allowNull = false, requireString = false } = {}) {
  const result = new Map();
  if (rawMap === undefined) return result;
  assertPlainObject(rawMap, label);
  for (const [key, val] of Object.entries(rawMap)) {
    const n = parseChapterN(key, `${label} chapter key "${key}"`);
    if (result.has(n)) {
      throw httpError(400, `${label} contains duplicate entries for chapter ${formatChapterKey(n)}.`);
    }
    if (allowNull && val === null) {
      result.set(n, null);
    } else if (requireString) {
      if (typeof val !== 'string') {
        throw httpError(400, `${label}["${key}"] must be a string.`);
      }
      assertValidUnicode(val, `${label}["${key}"]`);
      result.set(n, val);
    } else if (typeof val === 'string') {
      assertValidUnicode(val, `${label}["${key}"]`);
      result.set(n, val);
    } else {
      throw httpError(400, `${label}["${key}"] must be a string${allowNull ? ' or null' : ''}.`);
    }
  }
  return result;
}

function parseOptionalPartN(item, index) {
  // Part entry (no `n`): integer `item.part` keeps that number;
  // `true`, `null`, or `""` allocates a new part number.
  if (typeof item.part === 'number') {
    return parseChapterN(item.part, `order[${index}].part`);
  }
  if (typeof item.part === 'string') {
    const trimmed = item.part.trim();
    if (trimmed === '') return null;
    if (/^\d+$/.test(trimmed)) return parseChapterN(trimmed, `order[${index}].part`);
    throw httpError(400, `order[${index}].part must be a positive integer, true, or null.`);
  }
  if (item.part === true || item.part === null) {
    return null;
  }
  throw httpError(400, `order[${index}].part must be a positive integer, true, or null.`);
}

function validateOrder(rawOrder, existingParts = []) {
  if (!Array.isArray(rawOrder)) {
    throw httpError(400, 'order must be an array.');
  }

  const seenPartNs = new Set();
  let maxPartN = 0;
  for (const p of Array.isArray(existingParts) ? existingParts : []) {
    if (p && typeof p === 'object') {
      const pn = Number(p.n ?? p.part);
      if (Number.isInteger(pn) && pn > maxPartN) maxPartN = pn;
    }
  }

  const parsedItems = [];
  const seenChapterNs = new Set();

  for (let i = 0; i < rawOrder.length; i++) {
    const item = rawOrder[i];
    assertPlainObject(item, `order[${i}]`);

    // An entry with `n` (even if `part` is also present) is a chapter;
    // its `part` field is ignored and its place in `order` decides its part.
    if (item.n !== undefined && item.n !== null) {
      const n = parseChapterN(item.n, `order[${i}].n`);
      if (seenChapterNs.has(n)) {
        throw httpError(400, `Duplicate chapter number ${n} in order.`);
      }
      seenChapterNs.add(n);

      if (item.title !== undefined && typeof item.title !== 'string') {
        throw httpError(400, `order[${i}].title must be a string.`);
      }
      const title = item.title !== undefined ? item.title : '';
      assertValidUnicode(title, `order[${i}].title`);

      if (item.summary !== undefined && item.summary !== null && typeof item.summary !== 'string') {
        throw httpError(400, `order[${i}].summary must be a string.`);
      }
      const summary = item.summary != null ? item.summary : undefined;
      if (summary !== undefined) assertValidUnicode(summary, `order[${i}].summary`);

      let target;
      if (item.target !== undefined && item.target !== null) {
        if (typeof item.target !== 'number' || !Number.isFinite(item.target) || item.target < 0) {
          throw httpError(400, `order[${i}].target must be a non-negative number or null.`);
        }
        target = Math.round(item.target);
      } else if (item.target === null) {
        target = null;
      }

      parsedItems.push({ kind: 'chapter', n, title, summary, target });
    } else if ('part' in item && item.part !== undefined && item.part !== false) {
      const explicitPartN = parseOptionalPartN(item, i);
      if (explicitPartN !== null) {
        if (seenPartNs.has(explicitPartN)) {
          throw httpError(400, `Duplicate part number ${explicitPartN} in order.`);
        }
        seenPartNs.add(explicitPartN);
        if (explicitPartN > maxPartN) maxPartN = explicitPartN;
      }
      if (item.title !== undefined && typeof item.title !== 'string') {
        throw httpError(400, `order[${i}].title must be a string.`);
      }
      const partTitle = item.title !== undefined ? item.title : '';
      assertValidUnicode(partTitle, `order[${i}].title`);
      parsedItems.push({
        kind: 'part',
        explicitPartN,
        title: partTitle,
      });
    } else {
      throw httpError(400, `order[${i}] must specify either n (chapter) or part (part divider).`);
    }
  }

  const normalizedOrder = [];
  const chapterItems = [];
  const parts = [];
  let currentPart = null;

  for (const entry of parsedItems) {
    if (entry.kind === 'part') {
      const partN = entry.explicitPartN !== null ? entry.explicitPartN : ++maxPartN;
      currentPart = partN;
      parts.push({ n: partN, title: entry.title });
      normalizedOrder.push({ part: partN, title: entry.title });
    } else {
      const normEntry = { n: entry.n, title: entry.title };
      if (entry.summary !== undefined && entry.summary !== '') normEntry.summary = entry.summary;
      if (entry.target !== undefined && entry.target !== null) normEntry.target = entry.target;
      normalizedOrder.push(normEntry);

      chapterItems.push({
        n: entry.n,
        title: entry.title,
        summary: entry.summary,
        target: entry.target,
        part: currentPart,
      });
    }
  }

  return { normalizedOrder, chapterItems, seenNs: seenChapterNs, parts };
}

/**
 * The number the next new chapter gets: one that no chapter ever had, for its marks and earlier versions are found by it.
 * The trash is asked too, as an older `manuscript.json` may have been copied into the draft's folder, and knows nothing of
 * the chapters that came after it.
 */
export async function computeNextN(archiveDir, msId, meta, extraNs = [], dirEntries = null) {
  let maxN = lastNumberIn(meta);
  for (const n of [
    ...extraNs,
    ...(await listDiskChapterNs(manuscriptDir(archiveDir, msId), dirEntries)),
    ...(await listTrashedChapterNs(archiveDir, msId)),
  ]) {
    if (Number.isInteger(n) && n > maxN) maxN = n;
  }
  return maxN + 1;
}

async function readUndoCache(archiveDir, msId) {
  const undoPath = manuscriptUndoPath(archiveDir, msId);
  try {
    const raw = await fs.readFile(undoPath, 'utf8');
    const parsed = JSON.parse(raw);
    if (
      parsed &&
      typeof parsed === 'object' &&
      !Array.isArray(parsed) &&
      parsed.revs &&
      typeof parsed.revs === 'object' &&
      !Array.isArray(parsed.revs) &&
      parsed.state !== undefined
    ) {
      return { revs: parsed.revs, state: parsed.state };
    }
    return null;
  } catch {
    // Undo cache is disposable; if missing or corrupted, return null cleanly.
    return null;
  }
}

const renameCaseOnly = (msDir, oldFile, newFile) => renameLetters(safeResolve(msDir, oldFile), safeResolve(msDir, newFile));

/**
 * A chapter with another title gets another file name. There is one file of it at every moment: were the app to stop with
 * two, the one that is not in the list would come back as a chapter of its own when this one is removed. Until the list
 * is written the chapter is found by its number, so its file may have another name than the list says.
 */
async function renameKeepingCopy(archiveDir, from, to) {
  await copyToTrash(archiveDir, from);
  if (!isSameFileName(from, to)) await renameWithRetry(from, to);
}

/**
 * Find the exact index where a single restored (previously removed) chapter belongs
 * inside `existingChapters`, respecting part boundaries and its version neighbors.
 */
function findRestoreInsertIndex(existingChapters, existingParts, loadedEntries, targetN, restoredPart) {
  const parts = Array.isArray(existingParts) ? existingParts : [];
  const partOrderIndex = new Map();
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (p && typeof p === 'object') {
      const pn = p.n ?? p.part;
      if (pn !== undefined && pn !== null) partOrderIndex.set(String(pn), i);
    }
  }

  let regionStart = 0;
  let regionEnd = existingChapters.length;

  if (partOrderIndex.size > 0) {
    if (restoredPart === null || restoredPart === undefined || !partOrderIndex.has(String(restoredPart))) {
      // Unparted leading section: strictly before the first chapter belonging to any known part.
      regionStart = 0;
      regionEnd = existingChapters.findIndex(
        (ch) => ch && ch.part != null && partOrderIndex.has(String(ch.part))
      );
      if (regionEnd === -1) regionEnd = existingChapters.length;
    } else {
      const targetPartIdx = partOrderIndex.get(String(restoredPart));
      regionStart = existingChapters.length;
      regionEnd = existingChapters.length;
      for (let i = 0; i < existingChapters.length; i++) {
        const ch = existingChapters[i];
        const chPartIdx =
          ch && ch.part != null && partOrderIndex.has(String(ch.part))
            ? partOrderIndex.get(String(ch.part))
            : -1;
        if (chPartIdx >= targetPartIdx && regionStart === existingChapters.length) {
          regionStart = i;
        }
        if (chPartIdx > targetPartIdx) {
          regionEnd = i;
          break;
        }
      }
    }
  }

  const indexByNInRegion = new Map();
  for (let i = regionStart; i < regionEnd; i++) {
    const ch = existingChapters[i];
    if (ch && Number.isInteger(Number(ch.n))) {
      indexByNInRegion.set(Number(ch.n), i);
    }
  }

  const vIdx = loadedEntries.findIndex((e) => Number(e.n) === targetN);
  if (vIdx !== -1) {
    // Prefer inserting immediately after the nearest predecessor present in this region.
    for (let i = vIdx - 1; i >= 0; i--) {
      const prevN = Number(loadedEntries[i].n);
      if (indexByNInRegion.has(prevN)) {
        return indexByNInRegion.get(prevN) + 1;
      }
    }
    // Otherwise insert immediately before the nearest successor present in this region.
    for (let i = vIdx + 1; i < loadedEntries.length; i++) {
      const nextN = Number(loadedEntries[i].n);
      if (indexByNInRegion.has(nextN)) {
        return indexByNInRegion.get(nextN);
      }
    }
    if (vIdx === 0) return regionStart;
  }

  return regionEnd;
}

/** The files of yours that the draft shows without their being in `manuscript.json`. */
async function shownBeside(archiveDir, msId, meta, besides = null) {
  const msDir = manuscriptDir(archiveDir, msId), chapters = Array.isArray(meta.chapters) ? meta.chapters : [];
  const listed = new Set(chapters.map((c) => c?.file).filter((f) => typeof f === 'string' && f));
  const names = listMdFileNames(await listDirSafe(msDir)).filter((f) => !isSameFileName(f, besides));
  return discoverUnlistedChapters(archiveDir, msId, msDir, chapters, listed, names, typeof meta.nextN === 'number' ? meta.nextN : 1);
}

/** Every chapter that the draft shows: `[{ n, file, title, listed }]`. When its list cannot be read, or is gone, the files say it. */
export async function chaptersShown(archiveDir, msId) {
  const meta = await readJsonIfExists(manuscriptMetaPath(archiveDir, msId), null).catch(() => null);
  const chapters = (Array.isArray(meta?.chapters) ? meta.chapters : []).filter((c) => typeof c?.file === 'string' && Number.isInteger(Number(c.n)));
  const beside = await shownBeside(archiveDir, msId, { ...meta, chapters });
  return [...chapters.map((c) => [c, true]), ...beside.map((c) => [c, false])].map(([{ n, file, title }, listed]) => ({ n: Number(n), file, title, listed }));
}

/**
 * `shown` are files of yours that the draft shows so far without their being in `manuscript.json`, `chapters` those that stand
 * there now. When one of these has the number of such a file, or the one its name begins with, the file would be taken for what
 * an interrupted save left, and not be shown any more. Then all of them are listed, each with its number, or the next free one.
 * What the app itself kept from Obsidian is not yours to list, nor another computer's version of a chapter that is there again:
 * both are shown beside their chapter, and the first as a chapter while that is gone.
 * With `always` everything that the draft shows as a chapter is listed, with the number that it shows.
 */
function listYours(msId, shown, chapters, nextN, always = false) {
  const taken = new Set(chapters.map((c) => Number(c?.n)).filter(Number.isInteger));
  const files = chapters.map((c) => c?.file).filter((f) => typeof f === 'string' && f), names = [...files, ...shown.map((u) => u.file)];
  const rest = shown.filter((u) => !files.some((f) => isSameFileName(f, u.file)) && (always || (!isKeptFromObsidian(u.file) && copyOfChapter(u.file, names) === null)));
  if (!always && !rest.some((u) => taken.has(u.n) || taken.has(Number(/^\d+/.exec(u.file)?.[0])))) return { yours: [], nextN };
  let next = Math.max(nextN, ...rest.map((u) => (taken.has(u.n) ? 0 : u.n + 1)));
  const yours = rest.map((u) => {
    const n = taken.has(u.n) ? next++ : u.n;
    return {
      id: formatChapterId(msId, n),
      manuscriptId: msId,
      n,
      title: u.title,
      file: u.file,
      part: null,
      words: u.words,
      rev: u.rev,
      status: u.words > 0 ? 'drafted' : 'unwritten',
      lastEdited: todayIso(),
      summary: '',
      motifs: [],
    };
  });
  return { yours, nextN: next };
}

/**
 * Lists a removed chapter again, once its file is there: `was` is its entry of the day that had it, `order` the chapters of
 * that day, and `names` are those its file had. When it never stood under this one, its name says the title, as with a file you
 * add by hand. It is not listed when another has its number or its file by now.
 */
export function bringChapterBack(archiveDir, msId, { was, order, names, file }) {
  return withManuscriptLock(archiveDir, msId, async () => {
    const metaPath = manuscriptMetaPath(archiveDir, msId);
    const meta = await readJsonIfExists(metaPath, null);
    if (!meta || typeof meta !== 'object') return false;
    const n = Number(was.n);
    const chapters = Array.isArray(meta.chapters) ? [...meta.chapters] : [];
    if (chapters.some((c) => c && (Number(c.n) === n || (typeof c.file === 'string' && isSameFileName(c.file, file))))) return false;
    const read = await readChapterBytes(manuscriptDir(archiveDir, msId), { n, file }, null, chapters);
    if (!read.exists) return false;
    const part = (Array.isArray(meta.parts) ? meta.parts : []).some((p) => p && (p.n ?? p.part) === was.part) ? was.part : null;
    const words = wordsIn(read.text);
    const title = isSameFileName(was.file, file) || chapterFileName(n, was.title) === file ? was.title : readChapterName(file).title;
    const back = { ...was, n, title, file, ...formerFiles({ formerFiles: names }, file), part, words, rev: read.rev, lastEdited: todayIso(), ...(words ? { status: 'drafted' } : {}) };
    chapters.splice(findRestoreInsertIndex(chapters, meta.parts, order, n, part), 0, back);
    const { yours, nextN } = listYours(msId, await shownBeside(archiveDir, msId, meta, file), chapters, await computeNextN(archiveDir, msId, meta, [n]));
    chapters.push(...yours);
    await atomicWriteJson(metaPath, { ...meta, words: chapters.reduce((sum, c) => sum + (Number(c?.words) || 0), 0), nextN, chapters });
    return true;
  });
}

/**
 * Before a rule is made for the chapter `ref` (`<draft>/<number>`): the number of a file of yours goes by the names beside
 * it until the draft is saved, and the rule would pass to another file with the next one that you add. So the numbers that
 * you see are written down.
 */
export async function keepNumbersFor(archiveDir, ref) {
  const [, msId, n] = /^([^/]+)\/(\d+)$/.exec(ref) || [];
  // Windows and macOS find the folder under other capitals too, and the draft has one id.
  if (!isManuscriptId(msId) || !(await listDirSafe(safeResolve(archiveDir, 'manuscripts'))).some((e) => e.name === msId)) return;
  await withManuscriptLock(archiveDir, msId, async () => {
    // A list that is broken shows no numbers to keep, and the rule is made all the same.
    const meta = await readJsonIfExists(manuscriptMetaPath(archiveDir, msId), null).catch((err) => { if (err instanceof SyntaxError) return null; throw err; });
    if (!meta || typeof meta !== 'object') return;
    const chapters = Array.isArray(meta.chapters) ? meta.chapters : [];
    const shown = await shownBeside(archiveDir, msId, meta);
    if (!shown.some((u) => u.n === Number(n))) return;
    const { yours, nextN } = listYours(msId, shown, chapters, await computeNextN(archiveDir, msId, meta), true);
    if (!yours.length) return;
    const words = yours.reduce((sum, c) => sum + c.words, Number(meta.words) || 0);
    await atomicWriteJson(manuscriptMetaPath(archiveDir, msId), { ...meta, words, nextN, chapters: [...chapters, ...yours] });
  });
}

/**
 * Build the `GET /api/manuscripts/:id/draft` payload directly from disk.
 * Includes any hand-added chapter files (not leftovers) after the last declared chapter.
 */
/** Tells one state of the names, the order and the purposes of the chapters from another, as `rev` does for a text. */
const orderRevOf = (meta) => hashBytes(Buffer.from(JSON.stringify(deriveOrderFromMeta(meta)), 'utf8'));

async function buildDraftResponse(archiveDir, msId) {
  const msDir = manuscriptDir(archiveDir, msId);
  const metaPath = manuscriptMetaPath(archiveDir, msId);
  const meta = await readJsonIfExists(metaPath, null);
  if (!meta || typeof meta !== 'object') {
    throw httpError(404, 'Manuscript not found.');
  }

  const dirEntries = await listDirSafe(msDir);
  const mdFiles = listMdFileNames(dirEntries);
  const declaredChapters = Array.isArray(meta.chapters) ? meta.chapters : [];
  const usedMdFiles = new Set();
  const texts = {};
  const chapters = [];
  let totalWords = 0;

  for (const ch of declaredChapters) {
    if (!ch || typeof ch !== 'object') continue;
    const n = Number(ch.n);
    const nn = formatChapterKey(n);
    const read = await readChapterBytes(msDir, ch, dirEntries, declaredChapters);
    if (read.exists && read.file) usedMdFiles.add(read.file);
    const words = wordsIn(read.text);
    totalWords += words;
    texts[nn] = { text: read.text, rev: read.rev };
    if (read.exists && read.fullPath) {
      await cacheChapterStat(read.fullPath, read.rev, words);
    }

    chapters.push({
      ...ch,
      id: ch.id || formatChapterId(msId, n),
      manuscriptId: msId,
      n,
      title: typeof ch.title === 'string' ? ch.title : `Chapter ${n}`,
      file: read.file || ch.file || chapterFileName(n, ch.title),
      part: ch.part !== undefined ? ch.part : null,
      words,
      rev: read.rev,
      summary: typeof ch.summary === 'string' ? ch.summary : '',
    });
  }

  const unlisted = await discoverUnlistedChapters(
    archiveDir,
    msId,
    msDir,
    chapters,
    usedMdFiles,
    mdFiles,
    typeof meta.nextN === 'number' ? meta.nextN : 1
  );

  for (const u of unlisted) {
    totalWords += u.words;
    texts[u.nn] = { text: u.text, rev: u.rev };
    await cacheChapterStat(u.fullPath, u.rev, u.words);
    chapters.push({
      id: u.id,
      manuscriptId: msId,
      n: u.n,
      title: u.title,
      file: u.file,
      part: null,
      words: u.words,
      rev: u.rev,
      status: u.words > 0 ? 'drafted' : 'unwritten',
      lastEdited: meta.started || todayIso(),
      summary: '',
      motifs: [],
    });
  }

  const nextN = await computeNextN(
    archiveDir,
    msId,
    meta,
    unlisted.map((u) => u.n),
    dirEntries
  );
  const undo = await readUndoCache(archiveDir, msId);

  const manuscript = {
    ...meta,
    id: meta.id || msId,
    words: totalWords,
    targetWords: typeof meta.targetWords === 'number' && Number.isFinite(meta.targetWords) ? meta.targetWords : null,
    dayTarget: typeof meta.dayTarget === 'number' && Number.isFinite(meta.dayTarget) ? meta.dayTarget : null,
    parts: Array.isArray(meta.parts) ? meta.parts : [],
    nextN,
    chapters,
  };
  delete manuscript.order;

  return { manuscript, texts, nextN, undo, orderRev: orderRevOf(meta) };
}

/**
 * Give the chapters of a draft the names that an import from Obsidian had for them when it was cut off. Until then the
 * words of such a chapter are in a file that nothing else reads: not an export, a backup, a kept day or the search.
 */
export async function finishRenames(archiveDir, msId) {
  if (!isManuscriptId(msId) || isObsidianImportRunning(archiveDir)) return;
  const msDir = manuscriptDir(archiveDir, msId);
  const planPath = safeResolve(msDir, '.reorg-plan.json');
  const exists = await fs.stat(planPath).catch(() => null);
  if (!exists) return;
  await withManuscriptLock(archiveDir, msId, async () => {
    if (isObsidianImportRunning(archiveDir)) return;
    const { recoverPendingChapterRenames } = await import('../notes/obsidian.mjs');
    await recoverPendingChapterRenames(msDir, manuscriptMetaPath(archiveDir, msId), { msId });
  });
}

/** The same for every draft, when the app starts. One that a locked file holds up is tried again when it is opened. */
export async function finishAllRenames(archiveDir) {
  for (const entry of await listDirSafe(safeResolve(archiveDir, 'manuscripts'))) {
    if (entry.isDirectory()) await finishRenames(archiveDir, entry.name).catch(() => {});
  }
}

/**
 * GET /api/manuscripts/:id/draft
 */
export async function getDraft(archiveDir, msId) {
  assertManuscriptId(msId);
  await finishRenames(archiveDir, msId);
  return buildDraftResponse(archiveDir, msId);
}

function changedElsewhere(changed, reordered = false) {
  const err = httpError(409, 'One or more chapters changed on disk since you last loaded them.');
  err.payload = { error: err.message, changed, ...(reordered && { reordered }) };
  return err;
}

/**
 * PUT /api/manuscripts/:id/draft
 * Body: `{ base, order, texts, orderRev? }`
 * Answer: `{ manuscript, revs, words, orderRev, version? }` or 409 `{ error, changed, reordered? }`.
 */
export async function saveDraft(archiveDir, msId, body, options = {}) {
  assertManuscriptId(msId);
  assertPlainObject(body, 'Request body');

  // Pre-validate shapes (including Unicode validity) before acquiring the lock.
  validateOrder(body.order);
  const baseByN = parseChapterMap(body.base, 'base', { allowNull: true });
  const textsByN = parseChapterMap(body.texts, 'texts', { requireString: true });
  const came = readCame(body.came);

  const now = options.now ?? Date.now();
  const sittingGapMs = options.sittingGapMs ?? SITTING_GAP_MS;

  return withManuscriptLock(archiveDir, msId, async () => {
    const msDir = manuscriptDir(archiveDir, msId);
    const metaPath = manuscriptMetaPath(archiveDir, msId);
    if (!isObsidianImportRunning(archiveDir)) {
      const planExists = await fs.stat(safeResolve(msDir, '.reorg-plan.json')).catch(() => null);
      if (planExists) {
        const { recoverPendingChapterRenames } = await import('../notes/obsidian.mjs');
        await recoverPendingChapterRenames(msDir, metaPath, { msId });
      }
    }
    const meta = await readJsonIfExists(metaPath, null);
    if (!meta || typeof meta !== 'object') {
      throw httpError(404, 'Manuscript not found.');
    }

    const { normalizedOrder, chapterItems, seenNs, parts } = validateOrder(body.order, meta.parts);

    // Every chapter named in texts must appear in order.
    for (const n of textsByN.keys()) {
      if (!seenNs.has(n)) {
        throw httpError(
          400,
          `Chapter ${formatChapterKey(n)} is in texts but missing from order.`
        );
      }
    }

    const existingChapters = Array.isArray(meta.chapters) ? meta.chapters : [];
    const existingByN = new Map();
    const usedDeclaredFiles = new Set();
    for (const ch of existingChapters) {
      if (ch && typeof ch === 'object' && Number.isInteger(Number(ch.n))) {
        existingByN.set(Number(ch.n), ch);
        if (typeof ch.file === 'string' && ch.file) usedDeclaredFiles.add(ch.file);
      }
    }

    const dirEntries = await listDirSafe(msDir);
    const mdFiles = listMdFileNames(dirEntries);
    const unlistedChapters = await discoverUnlistedChapters(
      archiveDir,
      msId,
      msDir,
      existingChapters,
      usedDeclaredFiles,
      mdFiles,
      typeof meta.nextN === 'number' ? meta.nextN : 1
    );
    const unlistedByN = new Map(unlistedChapters.map((u) => [u.n, u]));

    const removedDeclared = existingChapters.filter(
      (ch) => ch && typeof ch === 'object' && !seenNs.has(Number(ch.n))
    );
    // An unlisted hand-added chapter is removed only when the client explicitly
    // references it in `base` (showing it saw it in GET draft) and omits it from `order`.
    const removedUnlisted = unlistedChapters.filter(
      (u) => !seenNs.has(u.n) && baseByN.has(u.n)
    );

    // 1. Conflict check BEFORE any writes (Rule 2):
    // Compare `base` revs with actual bytes on disk for EVERY chapter named in `texts`
    // or missing from `order`.
    const nsToCheck = new Set();
    for (const n of textsByN.keys()) nsToCheck.add(n);
    for (const ch of removedDeclared) nsToCheck.add(Number(ch.n));
    for (const u of removedUnlisted) nsToCheck.add(u.n);

    const sortedCheckNs = [...nsToCheck].sort((a, b) => a - b);
    const diskReadsByN = new Map();
    const changed = {};

    for (const n of sortedCheckNs) {
      const nn = formatChapterKey(n);
      const existing = existingByN.get(n);

      if (existing) {
        const read = await readChapterBytes(msDir, existing, dirEntries, existingChapters);
        diskReadsByN.set(n, read);
        const expectedRev = baseByN.has(n) ? baseByN.get(n) : undefined;
        // What was sent before the app stopped is there already when it is sent again.
        const sameBytesRetry = textsByN.has(n) && hashBytes(textsByN.get(n)) === read.rev;
        if (expectedRev !== read.rev && !sameBytesRetry) {
          changed[nn] = { text: read.text, rev: read.rev };
        }
      } else if (unlistedByN.has(n)) {
        const u = unlistedByN.get(n);
        diskReadsByN.set(n, {
          exists: true,
          file: u.file,
          fullPath: u.fullPath,
          buf: u.buf,
          text: u.text,
          rev: u.rev,
        });
        const expectedRev = baseByN.has(n) ? baseByN.get(n) : undefined;
        // If retrying a new chapter save after a crash before manuscript.json, equal bytes are not a conflict.
        const sameBytesRetry =
          !baseByN.has(n) && textsByN.has(n) && hashBytes(textsByN.get(n)) === u.rev;
        if (expectedRev !== u.rev && !sameBytesRetry) {
          changed[nn] = { text: u.text, rev: u.rev };
        }
      } else {
        // Chapter is neither in manuscript.json nor an unlisted file on disk.
        // If the caller supplied a non-null base rev, the chapter changed (was removed).
        if (baseByN.has(n) && baseByN.get(n) !== null) {
          changed[nn] = { text: null, rev: null };
        }
      }
    }

    const prevOrderJson = JSON.stringify(deriveOrderFromMeta(meta));
    const nextOrderJson = JSON.stringify(normalizedOrder);
    const hasStructureChange = prevOrderJson !== nextOrderJson;
    // `order` is the whole list. Sent by one who has not seen the latest, it would take back what another changed.
    const reordered = typeof body.orderRev === 'string' && hasStructureChange && body.orderRev !== orderRevOf(meta);

    if (reordered || Object.keys(changed).length > 0) {
      throw changedElsewhere(changed, reordered);
    }

    // Determine whether this save makes any real change, and whether it takes much away.
    let largeWordDrop = false;
    let hasTextChange = false;

    for (const ch of removedDeclared) {
      const n = Number(ch.n);
      const read = diskReadsByN.get(n);
      const oldWords = read ? wordsIn(read.text) : (Number(ch.words) || 0);
      if (oldWords > LARGE_DELETE_WORDS) largeWordDrop = true;
      hasTextChange = true;
    }

    for (const u of removedUnlisted) {
      if (u.words > LARGE_DELETE_WORDS) largeWordDrop = true;
      hasTextChange = true;
    }

    for (const [n, newText] of textsByN.entries()) {
      const existing = existingByN.get(n) || unlistedByN.get(n);
      if (existing) {
        const read = diskReadsByN.get(n);
        const oldText = read ? read.text : '';
        if (newText !== oldText) {
          hasTextChange = true;
          largeWordDrop ||= takesMuch(oldText, newText);
        }
      } else {
        hasTextChange = true;
      }
    }

    const hasAnyChange = hasTextChange || hasStructureChange;

    // For the record of writing days: each text that changes here, and words that changed since the last save by another hand.
    const written = [];
    let elsewhere = 0;
    const foundElsewhere = (ch, rev, words) => {
      if (ch && typeof ch.rev === 'string' && ch.rev !== rev && Number.isFinite(Number(ch.words))) elsewhere += Math.max(0, words - Number(ch.words));
    };
    for (const [n, read] of diskReadsByN) {
      const gone = !textsByN.has(n);
      written.push({ n, before: read.text ?? '', after: gone ? '' : textsByN.get(n) });
      foundElsewhere(existingByN.get(n), read.rev, wordsIn(read.text));
    }
    for (const [n, text] of textsByN) if (!diskReadsByN.has(n)) written.push({ n, before: '', after: text });

    // 2. Phase 1: Automatic version snapshot (Rule 6) BEFORE mutating any manuscript files.
    const lastSaveAt = getLastSaveTime(archiveDir, msId);
    const isNewSitting = lastSaveAt === undefined || now - lastSaveAt >= sittingGapMs;
    const hadPriorContent = existingChapters.length > 0 || unlistedChapters.length > 0;
    let createdVersion = null;

    if (hasAnyChange && hadPriorContent && (isNewSitting || largeWordDrop)) {
      const preBuffers = new Map();
      for (const [n, read] of diskReadsByN.entries()) {
        if (existingByN.has(n) || unlistedByN.has(n)) preBuffers.set(n, read.buf);
      }
      createdVersion = await createVersionSnapshot(archiveDir, msId, {
        meta,
        chapterBuffers: preBuffers,
        unlistedChapters,
        name: null,
        auto: true,
        once: !isNewSitting,
        now,
      });
    }

    // 3. Collect files to move to `<archive>/.trash/` AFTER manuscript.json is written atomically.
    const filesToTrashAfterMeta = [];
    const supersededFiles = new Set();
    for (const ch of removedDeclared) {
      const n = Number(ch.n);
      const read = diskReadsByN.get(n) || (await readChapterBytes(msDir, ch, dirEntries, existingChapters));
      if (read.exists && read.file) {
        filesToTrashAfterMeta.push(read.file);
      }
    }
    for (const u of removedUnlisted) {
      filesToTrashAfterMeta.push(u.file);
    }

    const fileByN = new Map(); // the name each chapter's file gets
    const owners = fileOwners([...existingChapters, ...unlistedChapters]);
    for (const { n, title } of chapterItems) {
      const next = textsByN.has(n) ? Buffer.from(textsByN.get(n), 'utf8') : null;
      const file = await chapterNameBeside(msDir, chapterFileName(n, title), (existingByN.get(n) || unlistedByN.get(n))?.file, { next, theirs: (name) => owners.another(name, n) });
      fileByN.set(n, file);
      owners.give(file, n);
    }

    // Refresh revs/words for untouched chapters in parallel using high-res stat cache.
    const untouchedFreshByN = new Map();
    const untouchedToCheck = [];
    for (const item of chapterItems) {
      if (textsByN.has(item.n)) continue;
      const existing = existingByN.get(item.n);
      if (!existing) continue;
      const oldFile = typeof existing.file === 'string' && existing.file ? existing.file : null;
      const targetFile = fileByN.get(item.n);
      if (oldFile && oldFile !== targetFile) continue; // handled as rename below
      untouchedToCheck.push({ n: item.n, existing });
    }
    if (untouchedToCheck.length > 0) {
      const freshList = await Promise.all(
        untouchedToCheck.map(async ({ n, existing }) => [n, await readChapterRevFresh(msDir, existing, existingChapters)])
      );
      for (const [n, info] of freshList) {
        untouchedFreshByN.set(n, info);
        foundElsewhere(existingByN.get(n), info.rev, info.words);
      }
    }

    // 4. Write new/updated/renamed/restored chapter files atomically BEFORE writing manuscript.json.
    const nextChapters = [];
    const revs = {};
    let totalWords = 0;
    const activeFilesLower = new Set();
    const restoredPlanNs = [];

    for (const item of chapterItems) {
      const { n, title, summary, target } = item;
      const nn = formatChapterKey(n);
      const existing = existingByN.get(n) || null;
      const unlisted = !existing ? unlistedByN.get(n) || null : null;
      if (!existing && !unlisted) restoredPlanNs.push(n);
      const oldFile =
        existing && typeof existing.file === 'string' && existing.file
          ? existing.file
          : unlisted
            ? unlisted.file
            : null;
      const targetFile = fileByN.get(n);
      const targetPath = safeResolve(msDir, targetFile);
      activeFilesLower.add(targetFile.normalize('NFC').toLowerCase());

      let chRev;
      let chWords;
      let editedNow = false;
      let cameFrom = oldFile; // a file that you added by hand had a name before it was a chapter in `manuscript.json`

      if (textsByN.has(n)) {
        const newText = textsByN.get(n);
        const newBuf = Buffer.from(newText, 'utf8');
        chRev = hashBytes(newBuf);
        chWords = wordsIn(newText);

        const prevRead = diskReadsByN.get(n);
        const needsWrite =
          !prevRead ||
          !prevRead.exists ||
          prevRead.rev !== chRev ||
          !oldFile ||
          oldFile !== targetFile;

        if (needsWrite) {
          // If overwriting a hand-added (unlisted) chapter in place without a pre-save version,
          // keep a copy of its original bytes in `.trash/` first so nothing is ever lost.
          if (unlisted && !createdVersion && prevRead && prevRead.rev !== chRev && isSameFileName(oldFile, targetFile)) {
            await copyToTrash(archiveDir, unlisted.fullPath);
          }
          if (oldFile && oldFile !== targetFile && isSameFileName(oldFile, targetFile)) {
            await renameCaseOnly(msDir, oldFile, targetFile);
          } else {
            // Never overwrite an unaccounted file sitting at targetFile: move it to `.trash/` first.
            await trashUnaccountedFileAtTarget(archiveDir, msDir, targetFile, prevRead?.file || oldFile);
            if (existing && prevRead?.exists && (oldFile !== targetFile || prevRead.file !== targetFile)) await renameKeepingCopy(archiveDir, prevRead.fullPath, targetPath);
          }
          // Another program may have written it since it was read above: then both texts are shown to you, as when it had before.
          const was = prevRead?.exists && (existing || isSameFileName(oldFile, targetFile)) ? prevRead.buf : null;
          await atomicWriteFile(targetPath, newBuf, null, { beforeRename: async () => {
            const now = await fs.readFile(targetPath).catch((err) => { if (err.code === 'ENOENT') return null; throw err; });
            if (now && !was?.equals(now)) throw changedElsewhere({ [nn]: { text: now.toString('utf8'), rev: hashBytes(now) } });
          } });
          await cacheChapterStat(targetPath, chRev, chWords);
          if (!existing && oldFile && !isSameFileName(oldFile, targetFile)) {
            filesToTrashAfterMeta.push(oldFile);
            supersededFiles.add(oldFile);
          }
        }
        editedNow = !prevRead || prevRead.rev !== chRev;
      } else if (existing) {
        const needsRename = oldFile && oldFile !== targetFile;
        if (needsRename) {
          const read = await readChapterBytes(msDir, existing, dirEntries, existingChapters);
          chRev = read.rev;
          chWords = wordsIn(read.text);
          if (isSameFileName(oldFile, targetFile)) {
            await renameCaseOnly(msDir, oldFile, targetFile);
            await cacheChapterStat(targetPath, chRev, chWords);
          } else {
            await trashUnaccountedFileAtTarget(archiveDir, msDir, targetFile, read.file);
            if (read.exists) await renameKeepingCopy(archiveDir, read.fullPath, targetPath);
            else await atomicWriteFile(targetPath, read.buf);
            await cacheChapterStat(targetPath, chRev, chWords);
          }
        } else {
          const fresh = untouchedFreshByN.get(n) || (await readChapterRevFresh(msDir, existing, existingChapters));
          chRev = fresh.rev;
          chWords = fresh.words;
        }
      } else {
        // Chapter not currently in manuscript.json and not in `texts`:
        // 1. Check if a file for `n` already sits in `msDir` (hand-added or interrupted removal).
        const onDisk = unlisted
          ? { exists: true, file: unlisted.file, buf: unlisted.buf, text: unlisted.text, rev: unlisted.rev }
          : await findChapterFileOnDisk(msDir, { n }, dirEntries.filter((d) => !owners.another(d.name, n)), existingChapters).then(async (found) => {
              if (!found) return null;
              const buf = await fs.readFile(found.fullPath);
              return {
                exists: true,
                file: found.file,
                buf,
                text: buf.toString('utf8'),
                rev: hashBytes(buf),
              };
            });

        if (onDisk && onDisk.exists) {
          cameFrom = onDisk.file;
          chRev = onDisk.rev;
          chWords = wordsIn(onDisk.text);
          if (onDisk.file !== targetFile) {
            if (isSameFileName(onDisk.file, targetFile)) {
              await renameCaseOnly(msDir, onDisk.file, targetFile);
            } else {
              await trashUnaccountedFileAtTarget(archiveDir, msDir, targetFile, onDisk.file);
              await atomicWriteFile(targetPath, onDisk.buf);
              filesToTrashAfterMeta.push(onDisk.file);
              supersededFiles.add(onDisk.file);
            }
            await cacheChapterStat(targetPath, chRev, chWords);
          }
        } else {
          // 2. Otherwise check `.trash/` for the most recent trashed copy of chapter `n`.
          const trashed = await findLatestTrashedChapter(archiveDir, msId, n);
          const buf = trashed ? trashed.buf : Buffer.alloc(0);
          chRev = trashed ? trashed.rev : EMPTY_REV;
          chWords = wordsIn(buf.toString('utf8'));
          await trashUnaccountedFileAtTarget(archiveDir, msDir, targetFile, null);
          await atomicWriteFile(targetPath, buf);
          await cacheChapterStat(targetPath, chRev, chWords);
          if (trashed) {
            written.push({ n, before: '', after: buf.toString('utf8') });
            came.push({ how: 'restored', words: wordsIn(buf.toString('utf8')), kept: true });
          }
          editedNow = true;
        }
      }

      // Chapters before the first part entry in `order` have no part (`null`).
      const partValue = item.part;

      const nextStatus =
        existing && existing.status && existing.status !== 'unwritten'
          ? existing.status
          : chWords > 0
            ? 'drafted'
            : 'unwritten';

      const chapterEntry = {
        ...(existing || {}),
        id: formatChapterId(msId, n),
        manuscriptId: msId,
        n,
        title,
        file: targetFile,
        ...formerFiles(existing || { file: cameFrom }, targetFile),
        part: partValue,
        words: chWords,
        rev: chRev,
        status: nextStatus,
        lastEdited: editedNow || !existing?.lastEdited ? todayIso() : existing.lastEdited,
        summary: summary !== undefined ? summary : (existing && typeof existing.summary === 'string' ? existing.summary : ''),
        motifs: existing && Array.isArray(existing.motifs) ? existing.motifs : [],
      };
      if (target !== undefined) {
        if (target === null) delete chapterEntry.target;
        else chapterEntry.target = target;
      }
      delete chapterEntry.text;
      delete chapterEntry.rawText;
      delete chapterEntry.hasFullText;

      nextChapters.push(chapterEntry);
      revs[nn] = chRev;
      totalWords += chWords;
    }

    // One that the window which saves does not know of yet stays in the draft.
    const unseen = unlistedChapters.filter((u) => !seenNs.has(u.n) && !baseByN.has(u.n));
    const { yours, nextN } = listYours(msId, unseen, nextChapters, await computeNextN(
      archiveDir,
      msId,
      meta,
      chapterItems.map((c) => c.n),
      dirEntries
    ));
    for (const ch of yours) {
      nextChapters.push(ch);
      revs[formatChapterKey(ch.n)] = ch.rev;
      totalWords += ch.words;
    }

    const updatedMeta = {
      ...meta,
      id: meta.id || msId,
      words: totalWords,
      targetWords: typeof meta.targetWords === 'number' && Number.isFinite(meta.targetWords) ? meta.targetWords : null,
      dayTarget: typeof meta.dayTarget === 'number' && Number.isFinite(meta.dayTarget) ? meta.dayTarget : null,
      parts,
      nextN,
      chapters: nextChapters,
    };
    delete updatedMeta.order;

    if (typeof options.beforeMetaWrite === 'function') {
      await options.beforeMetaWrite({ updatedMeta, filesToTrashAfterMeta });
    }

    // 5. Write manuscript.json atomically LAST.
    await atomicWriteJson(metaPath, updatedMeta);
    await acknowledgeLocalFileChange(archiveDir, `manuscripts/${msId}`, { prefix: true }).catch(() => {});

    if (typeof options.afterMetaWrite === 'function') {
      await options.afterMetaWrite({ updatedMeta, filesToTrashAfterMeta });
    }

    // 6. Move removed and superseded files into `<archive>/.trash/` (never unlink).
    for (const oldFile of filesToTrashAfterMeta) {
      if (!oldFile) continue;
      if (activeFilesLower.has(oldFile.normalize('NFC').toLowerCase())) continue;
      await trashChapterFile(archiveDir, msId, oldFile, { includeWaitingCopies: !supersededFiles.has(oldFile) });
    }
    // Keep chapter plans in lockstep: trash plans of removed chapters and restore plans of restored chapters.
    const removedPlanNs = [
      ...removedDeclared.map((ch) => Number(ch.n)),
      ...removedUnlisted.map((u) => Number(u.n)),
    ].filter((n) => Number.isInteger(n) && n >= 1 && !seenNs.has(n));
    if (removedPlanNs.length > 0 || restoredPlanNs.length > 0) {
      await syncPlansForChapters(archiveDir, msId, { removedNs: removedPlanNs, restoredNs: restoredPlanNs });
    }

    // Only advance the sitting timer when this save actually changed something (Review #1).
    if (hasAnyChange) {
      recordSaveTime(archiveDir, msId, now);
    }

    const standing = async () => {
      let n = written.reduce((sum, w) => sum + wordsIn(w.before), 0);
      for (const ch of nextChapters) if (!written.some((w) => w.n === ch.n)) n += wordsIn((await readChapterBytes(msDir, ch, null, nextChapters)).text);
      return n;
    };
    noteWriting(archiveDir, msId, { changes: written, came, fresh: isNewSitting, elsewhere, stood: standing, now });

    return {
      manuscript: updatedMeta,
      revs,
      words: totalWords,
      orderRev: orderRevOf(updatedMeta),
      ...(createdVersion && !createdVersion.there ? { version: createdVersion } : {}),
    };
  });
}

/**
 * PATCH /api/manuscripts/:id
 * Body: `{ title?, byline?, targetWords?, dayTarget?, targetDate?, style?, beside? }`
 */
export async function patchManuscript(archiveDir, msId, body) {
  assertManuscriptId(msId);
  assertPlainObject(body, 'Request body');

  const keys = Object.keys(body);
  for (const key of keys) {
    if (!ALLOWED_PATCH_KEYS.has(key)) {
      throw httpError(400, `Field "${key}" cannot be updated here.`);
    }
  }

  const patch = {};

  if ('title' in body) {
    if (typeof body.title !== 'string' || !body.title.trim()) {
      throw httpError(400, 'Manuscript title must be a non-empty string.');
    }
    assertValidUnicode(body.title, 'title');
    patch.title = body.title.trim();
  }

  if ('byline' in body) {
    if (body.byline !== null && typeof body.byline !== 'string') {
      throw httpError(400, 'byline must be a string or null.');
    }
    if (typeof body.byline === 'string') assertValidUnicode(body.byline, 'byline');
    patch.byline = body.byline === null ? '' : body.byline;
  }

  if ('targetWords' in body) {
    if (body.targetWords !== null) {
      if (
        typeof body.targetWords !== 'number' ||
        !Number.isInteger(body.targetWords) ||
        body.targetWords < 0
      ) {
        throw httpError(400, 'targetWords must be a non-negative integer or null.');
      }
    }
    patch.targetWords = body.targetWords;
  }

  if ('dayTarget' in body) {
    if (body.dayTarget !== null) {
      if (
        typeof body.dayTarget !== 'number' ||
        !Number.isInteger(body.dayTarget) ||
        body.dayTarget < 0
      ) {
        throw httpError(400, 'dayTarget must be a non-negative integer or null.');
      }
    }
    patch.dayTarget = body.dayTarget;
  }

  if ('targetDate' in body) {
    if (body.targetDate !== null && !isDay(body.targetDate)) {
      throw httpError(400, 'targetDate must be a day like 2027-03-01, or null.');
    }
    patch.targetDate = body.targetDate;
  }

  if ('style' in body) {
    if (body.style !== null && typeof body.style !== 'string') {
      throw httpError(400, 'style must be a string or null.');
    }
    if (typeof body.style === 'string') assertValidUnicode(body.style, 'style');
    patch.style = body.style;
  }

  if ('stage' in body) {
    if (body.stage !== null && body.stage !== 'active' && body.stage !== 'resting' && body.stage !== 'finished') {
      throw httpError(400, 'stage must be active, resting, finished, or null.');
    }
    patch.stage = body.stage;
  }

  if ('beside' in body) {
    if (body.beside !== null && typeof body.beside !== 'string') {
      if (typeof body.beside !== 'object' || Array.isArray(body.beside)) {
        throw httpError(400, 'beside must be a string, an object, or null.');
      }
      assertPlainObject(body.beside, 'beside');
      if (Buffer.byteLength(JSON.stringify(body.beside), 'utf8') > MAX_BESIDE_BYTES) {
        throw httpError(400, 'beside value is too large.');
      }
    } else if (typeof body.beside === 'string') {
      assertValidUnicode(body.beside, 'beside');
    }
    patch.beside = body.beside;
  }

  return withManuscriptLock(archiveDir, msId, async () => {
    const metaPath = manuscriptMetaPath(archiveDir, msId);
    const meta = await readJsonIfExists(metaPath, null);
    if (!meta || typeof meta !== 'object') {
      throw httpError(404, 'Manuscript not found.');
    }

    const updated = {
      ...meta,
      targetWords: typeof meta.targetWords === 'number' && Number.isFinite(meta.targetWords) ? meta.targetWords : null,
      dayTarget: typeof meta.dayTarget === 'number' && Number.isFinite(meta.dayTarget) ? meta.dayTarget : null,
      ...patch,
    };
    if (patch.title && patch.title !== meta.title) {
      await rememberFormerTitles(archiveDir, msId, [meta.title, meta.short]).catch(() => {});
    }
    await atomicWriteJson(metaPath, updated);
    await acknowledgeLocalFileChange(archiveDir, `manuscripts/${msId}`, { prefix: true }).catch(() => {});
    return { manuscript: updated };
  });
}

/**
 * PUT /api/manuscripts/:id/undo
 * Body: `{ revs, state }` (max 4 MB)
 */
export async function saveUndo(archiveDir, msId, body) {
  assertManuscriptId(msId);
  assertPlainObject(body, 'Request body');

  if (!body.revs || typeof body.revs !== 'object' || Array.isArray(body.revs)) {
    throw httpError(400, 'revs must be an object mapping chapter keys to hashes.');
  }
  assertPlainObject(body.revs, 'revs');
  for (const [k, v] of Object.entries(body.revs)) {
    parseChapterN(k, `revs key "${k}"`);
    if (typeof v !== 'string') {
      throw httpError(400, `revs["${k}"] must be a string.`);
    }
  }

  if (body.state === undefined) {
    throw httpError(400, 'state is required.');
  }

  const payload = { revs: body.revs, state: body.state };
  const serialized = JSON.stringify(payload) + '\n';
  if (Buffer.byteLength(serialized, 'utf8') > MAX_UNDO_BYTES) {
    throw httpError(413, 'Undo state exceeds the 4 MB limit.');
  }

  return withManuscriptLock(archiveDir, msId, async () => {
    const metaPath = manuscriptMetaPath(archiveDir, msId);
    const meta = await readJsonIfExists(metaPath, null);
    if (!meta || typeof meta !== 'object') {
      throw httpError(404, 'Manuscript not found.');
    }
    await atomicWriteFile(manuscriptUndoPath(archiveDir, msId), serialized, 'utf8');
    return { ok: true };
  });
}

/**
 * POST /api/manuscripts/:id/versions/:v/restore
 * Body: `{ n? }`
 * Keeps the present as an automatic version first, then restores either the whole
 * manuscript or a single chapter `n`, returning the same shape as `GET /draft`.
 */
export async function restoreVersion(archiveDir, msId, versionId, body = {}, options = {}) {
  assertManuscriptId(msId);
  assertVersionId(versionId);
  if (body !== undefined && body !== null) {
    assertPlainObject(body, 'Request body');
  }

  let targetN = null;
  if (body && body.n !== undefined && body.n !== null) {
    targetN = parseChapterN(body.n, 'n');
  }

  const now = options.now ?? Date.now();

  return withManuscriptLock(archiveDir, msId, async () => {
    const msDir = manuscriptDir(archiveDir, msId);
    const metaPath = manuscriptMetaPath(archiveDir, msId);
    const meta = await readJsonIfExists(metaPath, null);
    if (!meta || typeof meta !== 'object') {
      throw httpError(404, 'Manuscript not found.');
    }

    const loaded = await loadVersionFull(archiveDir, msId, versionId);
    const versionEntriesByN = new Map(loaded.entries.map((e) => [Number(e.n), e]));
    // A version of one chapter alone says nothing of the others: only that chapter comes back from it.
    if (targetN === null && loaded.record.only) targetN = Number(loaded.entries[0]?.n);

    if (targetN !== null && !versionEntriesByN.has(targetN)) {
      throw httpError(404, `Chapter ${formatChapterKey(targetN)} is not in that version.`);
    }
    await closeAsIn(archiveDir, msId, loaded, targetN);

    // 1. Always keep the present as a version FIRST before modifying active files.
    await createVersionSnapshot(archiveDir, msId, {
      meta,
      name: null,
      auto: true,
      now,
    });

    const existingChapters = Array.isArray(meta.chapters) ? meta.chapters : [];
    const existingByN = new Map(
      existingChapters
        .filter((c) => c && typeof c === 'object' && Number.isInteger(Number(c.n)))
        .map((c) => [Number(c.n), c])
    );

    const shown = await shownBeside(archiveDir, msId, meta);
    const owners = fileOwners(existingChapters);
    const nameFor = async (n, vEntry, own, next) => {
      const wanted = chapterFileName(n, vEntry.title);
      const file = await chapterNameBeside(msDir, wanted, own, { next, had: vEntry.file || wanted, theirs: (name) => owners.another(name, n) });
      owners.give(file, n);
      return file;
    };

    const filesToTrashAfterMeta = [];
    const activeFilesLower = new Set();
    const written = [];
    const standing = async (ch) => (ch ? (await readChapterBytes(msDir, ch, null, existingChapters)).text : '');

    if (targetN !== null) {
      // Single-chapter restore
      const vEntry = versionEntriesByN.get(targetN);
      const buf = loaded.buffersByN.get(targetN) || Buffer.alloc(0);
      const rev = hashBytes(buf);
      const words = wordsIn(buf.toString('utf8'));
      const existing = existingByN.get(targetN) || null;
      const oldFile = existing && typeof existing.file === 'string' ? existing.file : null;
      const targetFile = await nameFor(targetN, vEntry, oldFile, buf);
      const targetPath = safeResolve(msDir, targetFile);
      const old = existing && (await readChapterBytes(msDir, existing, null, existingChapters));
      written.push({ n: targetN, before: await standing(existing), after: buf.toString('utf8') });

      if (oldFile && oldFile !== targetFile && isSameFileName(oldFile, targetFile)) {
        await renameCaseOnly(msDir, oldFile, targetFile);
      } else {
        await trashUnaccountedFileAtTarget(archiveDir, msDir, targetFile, old?.file);
        if (old?.exists && (oldFile !== targetFile || old.file !== targetFile)) await renameKeepingCopy(archiveDir, old.fullPath, targetPath);
      }
      await atomicWriteFile(targetPath, buf);
      await cacheChapterStat(targetPath, rev, words);

      const existingPartNs = new Set(
        (Array.isArray(meta.parts) ? meta.parts : [])
          .filter((p) => p && typeof p === 'object')
          .map((p) => p.n ?? p.part)
      );
      const restoredPart =
        existing && existing.part !== undefined
          ? existing.part
          : vEntry.part != null && existingPartNs.has(vEntry.part)
            ? vEntry.part
            : null;

      const restoredChapter = {
        ...(existing || {}),
        id: formatChapterId(msId, targetN),
        manuscriptId: msId,
        n: targetN,
        title: typeof vEntry.title === 'string' ? vEntry.title : '',
        file: targetFile,
        ...formerFiles(existing, targetFile),
        part: restoredPart,
        words,
        rev,
        status: words > 0 ? 'drafted' : (existing?.status || 'unwritten'),
        lastEdited: todayIso(),
        summary: typeof vEntry.summary === 'string' ? vEntry.summary : '',
        motifs: existing && Array.isArray(existing.motifs) ? existing.motifs : [],
      };
      if (typeof vEntry.target === 'number' && Number.isFinite(vEntry.target)) {
        restoredChapter.target = vEntry.target;
      } else {
        delete restoredChapter.target;
      }
      delete restoredChapter.text;
      delete restoredChapter.rawText;
      delete restoredChapter.hasFullText;

      const nextChapters = [...existingChapters];
      const existingIdx = nextChapters.findIndex((c) => c && Number(c.n) === targetN);
      if (existingIdx !== -1) {
        nextChapters[existingIdx] = restoredChapter;
      } else {
        const insertIdx = findRestoreInsertIndex(
          nextChapters,
          meta.parts,
          loaded.entries,
          targetN,
          restoredPart
        );
        nextChapters.splice(insertIdx, 0, restoredChapter);
      }

      for (const ch of nextChapters) {
        if (ch && typeof ch.file === 'string') {
          activeFilesLower.add(ch.file.normalize('NFC').toLowerCase());
        }
      }

      const { yours, nextN } = listYours(msId, shown, nextChapters, await computeNextN(archiveDir, msId, meta, [targetN]));
      nextChapters.push(...yours);
      const totalWords = nextChapters.reduce((acc, c) => acc + (Number(c.words) || 0), 0);
      const updatedMeta = {
        ...meta,
        id: meta.id || msId,
        words: totalWords,
        nextN,
        chapters: nextChapters,
      };
      delete updatedMeta.order;

      await atomicWriteJson(metaPath, updatedMeta);
    } else {
      // Whole-manuscript restore
      const versionNs = new Set(loaded.entries.map((e) => Number(e.n)));

      // Record any currently active chapter absent from the restored version to move to `.trash/` after manuscript.json.
      for (const ch of existingChapters) {
        if (!ch || typeof ch !== 'object') continue;
        const n = Number(ch.n);
        if (versionNs.has(n)) continue;
        const read = await readChapterBytes(msDir, ch, null, existingChapters);
        written.push({ n, before: read.text, after: '' });
        if (read.exists && read.file) {
          filesToTrashAfterMeta.push(read.file);
        }
      }

      // Write every chapter from the restored version atomically BEFORE manuscript.json.
      const nextChapters = [];
      let totalWords = 0;

      for (const vEntry of loaded.entries) {
        const n = Number(vEntry.n);
        const buf = loaded.buffersByN.get(n) || Buffer.alloc(0);
        const rev = hashBytes(buf);
        const words = wordsIn(buf.toString('utf8'));
        totalWords += words;

        const existing = existingByN.get(n) || null;
        written.push({ n, before: await standing(existing), after: buf.toString('utf8') });
        const oldFile = existing && typeof existing.file === 'string' ? existing.file : null;
        const targetFile = await nameFor(n, vEntry, oldFile, buf);
        const targetPath = safeResolve(msDir, targetFile);
        const old = existing && (await readChapterBytes(msDir, existing, null, existingChapters));
        activeFilesLower.add(targetFile.normalize('NFC').toLowerCase());

        if (oldFile && oldFile !== targetFile && isSameFileName(oldFile, targetFile)) {
          await renameCaseOnly(msDir, oldFile, targetFile);
        } else {
          await trashUnaccountedFileAtTarget(archiveDir, msDir, targetFile, old?.file);
          if (old?.exists && (oldFile !== targetFile || old.file !== targetFile)) await renameKeepingCopy(archiveDir, old.fullPath, targetPath);
        }
        await atomicWriteFile(targetPath, buf);
        await cacheChapterStat(targetPath, rev, words);

        const chapterEntry = {
          ...(existing || {}),
          id: formatChapterId(msId, n),
          manuscriptId: msId,
          n,
          title: typeof vEntry.title === 'string' ? vEntry.title : '',
          file: targetFile,
          ...formerFiles(existing, targetFile),
          part: vEntry.part !== undefined ? vEntry.part : null,
          words,
          rev,
          status: words > 0 ? 'drafted' : 'unwritten',
          lastEdited: todayIso(),
          summary: typeof vEntry.summary === 'string' ? vEntry.summary : '',
          motifs: existing && Array.isArray(existing.motifs) ? existing.motifs : [],
        };
        if (typeof vEntry.target === 'number' && Number.isFinite(vEntry.target)) {
          chapterEntry.target = vEntry.target;
        } else {
          delete chapterEntry.target;
        }
        delete chapterEntry.text;
        delete chapterEntry.rawText;
        delete chapterEntry.hasFullText;

        nextChapters.push(chapterEntry);
      }

      const restoredParts = loaded.order
        .filter((item) => item && item.part !== undefined && item.part !== false && item.n === undefined)
        .map((item) => ({ n: item.part, title: item.title || '' }));

      const { yours, nextN } = listYours(msId, shown, nextChapters, await computeNextN(
        archiveDir,
        msId,
        meta,
        nextChapters.map((c) => c.n)
      ));

      const updatedMeta = {
        ...meta,
        id: meta.id || msId,
        words: yours.reduce((sum, c) => sum + c.words, totalWords),
        parts: restoredParts,
        nextN,
        chapters: [...nextChapters, ...yours],
      };
      delete updatedMeta.order;

      await atomicWriteJson(metaPath, updatedMeta);
    }
    await acknowledgeLocalFileChange(archiveDir, `manuscripts/${msId}`, { prefix: true }).catch(() => {});

    for (const oldFile of filesToTrashAfterMeta) {
      if (!oldFile) continue;
      if (activeFilesLower.has(oldFile.normalize('NFC').toLowerCase())) continue;
      await trashChapterFile(archiveDir, msId, oldFile);
    }

    if (targetN !== null) {
      await syncPlansForChapters(archiveDir, msId, { restoredNs: [targetN] });
    } else {
      const versionNs = new Set(loaded.entries.map((e) => Number(e.n)));
      const removedRestoreNs = existingChapters
        .map((c) => Number(c?.n))
        .filter((n) => Number.isInteger(n) && n >= 1 && !versionNs.has(n));
      const addedRestoreNs = loaded.entries
        .map((e) => Number(e.n))
        .filter((n) => Number.isInteger(n) && n >= 1 && !existingByN.has(n));
      if (removedRestoreNs.length > 0 || addedRestoreNs.length > 0) {
        await syncPlansForChapters(archiveDir, msId, { removedNs: removedRestoreNs, restoredNs: addedRestoreNs });
      }
    }

    recordSaveTime(archiveDir, msId, now);
    noteWriting(archiveDir, msId, { changes: written, restored: true, now });
    return buildDraftResponse(archiveDir, msId);
  });
}
