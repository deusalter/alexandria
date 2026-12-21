import fs from 'node:fs/promises';
import {
  atomicWriteFile,
  atomicWriteJson,
  readJsonIfExists,
  safeResolve,
  todayIso,
  wordCount,
} from '../fs-atomic.mjs';
import { httpError } from '../http.mjs';
import {
  assertManuscriptId,
  assertPlainObject,
  assertVersionId,
  chapterFileName,
  EMPTY_REV,
  formatChapterId,
  formatChapterKey,
  hashBytes,
  isSameFileName,
  listDirSafe,
  manuscriptDir,
  manuscriptMetaPath,
  manuscriptUndoPath,
  MAX_UNDO_BYTES,
  parseChapterN,
  readChapterBytes,
  withManuscriptLock,
} from './paths.mjs';
import {
  findLatestTrashedChapter,
  listTrashedChapterNs,
  trashChapterFile,
} from './trash.mjs';
import {
  createVersionSnapshot,
  deriveOrderFromMeta,
  getLastSaveTime,
  LARGE_DELETE_WORDS,
  loadVersionFull,
  recordSaveTime,
  SITTING_GAP_MS,
} from './versions.mjs';

const ALLOWED_PATCH_KEYS = new Set([
  'title',
  'byline',
  'targetWords',
  'dayTarget',
  'style',
  'beside',
]);

const MAX_BESIDE_BYTES = 64 * 1024;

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
      result.set(n, val);
    } else if (typeof val === 'string') {
      result.set(n, val);
    } else {
      throw httpError(400, `${label}["${key}"] must be a string${allowNull ? ' or null' : ''}.`);
    }
  }
  return result;
}

function parseOptionalPartN(item, index) {
  // Part entry may specify an integer part number in `item.n` or `item.part`,
  // or omit it (`part: true` / `part: null` / `part: ''`) to allocate a new part number.
  if (item.n !== undefined && item.n !== null) {
    return parseChapterN(item.n, `order[${index}].n`);
  }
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

  // First pass: validate items and collect explicit part numbers so newly allocated part numbers never collide.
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

    const isPartEntry = 'part' in item && item.part !== undefined && item.part !== false;
    if (isPartEntry) {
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
      parsedItems.push({
        kind: 'part',
        explicitPartN,
        title: item.title !== undefined ? item.title : '',
      });
    } else if (item.n !== undefined) {
      const n = parseChapterN(item.n, `order[${i}].n`);
      if (seenChapterNs.has(n)) {
        throw httpError(400, `Duplicate chapter number ${n} in order.`);
      }
      seenChapterNs.add(n);

      if (item.title !== undefined && typeof item.title !== 'string') {
        throw httpError(400, `order[${i}].title must be a string.`);
      }
      const title = item.title !== undefined ? item.title : '';

      if (item.summary !== undefined && item.summary !== null && typeof item.summary !== 'string') {
        throw httpError(400, `order[${i}].summary must be a string.`);
      }
      const summary = item.summary != null ? item.summary : undefined;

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
    } else {
      throw httpError(400, `order[${i}] must specify either n (chapter) or part (part divider).`);
    }
  }

  // Second pass: assign part numbers to new part entries and tag each chapter with its current part (null before first part).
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

async function computeNextN(archiveDir, msId, meta, extraNs = []) {
  let maxN = 0;
  if (typeof meta.nextN === 'number' && Number.isInteger(meta.nextN) && meta.nextN >= 1) {
    maxN = Math.max(maxN, meta.nextN - 1);
  }
  for (const ch of Array.isArray(meta.chapters) ? meta.chapters : []) {
    if (ch && Number.isInteger(Number(ch.n)) && Number(ch.n) > maxN) {
      maxN = Number(ch.n);
    }
  }
  for (const n of extraNs) {
    if (Number.isInteger(n) && n > maxN) maxN = n;
  }
  const trashedNs = await listTrashedChapterNs(archiveDir, msId);
  for (const n of trashedNs) {
    if (n > maxN) maxN = n;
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
    // undo.json is a cache; if missing or corrupted, return null cleanly.
    return null;
  }
}

async function renameCaseOnly(msDir, oldFile, newFile) {
  const oldPath = safeResolve(msDir, oldFile);
  const newPath = safeResolve(msDir, newFile);
  const tmpPath = safeResolve(msDir, `.case-${process.pid}-${Date.now()}-${newFile}`);
  await fs.rename(oldPath, tmpPath);
  await fs.rename(tmpPath, newPath);
}

/**
 * Build the `GET /api/manuscripts/:id/draft` payload directly from disk.
 */
async function buildDraftResponse(archiveDir, msId) {
  const msDir = manuscriptDir(archiveDir, msId);
  const metaPath = manuscriptMetaPath(archiveDir, msId);
  const meta = await readJsonIfExists(metaPath, null);
  if (!meta || typeof meta !== 'object') {
    throw httpError(404, 'Manuscript not found.');
  }

  const dirEntries = await listDirSafe(msDir);
  const declaredChapters = Array.isArray(meta.chapters) ? meta.chapters : [];
  const texts = {};
  const chapters = [];
  let totalWords = 0;

  for (const ch of declaredChapters) {
    if (!ch || typeof ch !== 'object') continue;
    const n = Number(ch.n);
    const nn = formatChapterKey(n);
    const read = await readChapterBytes(msDir, ch, dirEntries);
    const words = wordCount(read.text);
    totalWords += words;
    texts[nn] = { text: read.text, rev: read.rev };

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

  const nextN = await computeNextN(archiveDir, msId, meta);
  const undo = await readUndoCache(archiveDir, msId);

  const manuscript = {
    ...meta,
    id: meta.id || msId,
    words: totalWords,
    parts: Array.isArray(meta.parts) ? meta.parts : [],
    nextN,
    chapters,
  };
  delete manuscript.order;

  return { manuscript, texts, nextN, undo };
}

/**
 * GET /api/manuscripts/:id/draft
 */
export async function getDraft(archiveDir, msId) {
  assertManuscriptId(msId);
  return buildDraftResponse(archiveDir, msId);
}

/**
 * PUT /api/manuscripts/:id/draft
 * Body: `{ base, order, texts }`
 * Answer: `{ manuscript, revs, words, version? }` or 409 `{ error, changed }`.
 */
export async function saveDraft(archiveDir, msId, body, options = {}) {
  assertManuscriptId(msId);
  assertPlainObject(body, 'Request body');

  // Pre-validate shapes before acquiring the lock.
  validateOrder(body.order);
  const baseByN = parseChapterMap(body.base, 'base', { allowNull: true });
  const textsByN = parseChapterMap(body.texts, 'texts', { requireString: true });

  const now = options.now ?? Date.now();
  const sittingGapMs = options.sittingGapMs ?? SITTING_GAP_MS;

  return withManuscriptLock(archiveDir, msId, async () => {
    const msDir = manuscriptDir(archiveDir, msId);
    const metaPath = manuscriptMetaPath(archiveDir, msId);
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
    for (const ch of existingChapters) {
      if (ch && typeof ch === 'object' && Number.isInteger(Number(ch.n))) {
        existingByN.set(Number(ch.n), ch);
      }
    }

    const removedChapters = existingChapters.filter(
      (ch) => ch && typeof ch === 'object' && !seenNs.has(Number(ch.n))
    );

    // 1. Conflict check BEFORE any writes (Rule 2):
    // Compare `base` revs with actual bytes on disk for EVERY chapter named in `texts`
    // or missing from `order`.
    const nsToCheck = new Set();
    for (const n of textsByN.keys()) nsToCheck.add(n);
    for (const ch of removedChapters) nsToCheck.add(Number(ch.n));

    const sortedCheckNs = [...nsToCheck].sort((a, b) => a - b);
    const diskReadsByN = new Map();
    const changed = {};

    for (const n of sortedCheckNs) {
      const nn = formatChapterKey(n);
      const existing = existingByN.get(n);

      if (existing) {
        const read = await readChapterBytes(msDir, existing);
        diskReadsByN.set(n, read);
        const expectedRev = baseByN.has(n) ? baseByN.get(n) : undefined;
        if (expectedRev !== read.rev) {
          changed[nn] = { text: read.text, rev: read.rev };
        }
      } else {
        // Chapter is not currently active in manuscript.json (new or previously trashed).
        // If the caller supplied a non-null base rev, the chapter changed (was removed).
        if (baseByN.has(n) && baseByN.get(n) !== null) {
          changed[nn] = { text: null, rev: null };
        }
      }
    }

    if (Object.keys(changed).length > 0) {
      const err = httpError(
        409,
        'One or more chapters changed on disk since you last loaded them.'
      );
      err.payload = {
        error: err.message,
        changed,
      };
      throw err;
    }

    // Determine whether this save makes any real change, and whether a >200-word drop occurs.
    let largeWordDrop = false;
    let hasTextChange = false;

    for (const ch of removedChapters) {
      const n = Number(ch.n);
      const read = diskReadsByN.get(n);
      const oldWords = read ? wordCount(read.text) : (Number(ch.words) || 0);
      if (oldWords > LARGE_DELETE_WORDS) {
        largeWordDrop = true;
      }
      hasTextChange = true;
    }

    for (const [n, newText] of textsByN.entries()) {
      const existing = existingByN.get(n);
      if (existing) {
        const read = diskReadsByN.get(n);
        const oldText = read ? read.text : '';
        if (newText !== oldText) {
          hasTextChange = true;
          const oldWords = wordCount(oldText);
          const newWords = wordCount(newText);
          if (oldWords - newWords > LARGE_DELETE_WORDS) {
            largeWordDrop = true;
          }
        }
      } else {
        hasTextChange = true;
      }
    }

    const prevOrderJson = JSON.stringify(deriveOrderFromMeta(meta));
    const nextOrderJson = JSON.stringify(normalizedOrder);
    const hasStructureChange = prevOrderJson !== nextOrderJson;
    const hasAnyChange = hasTextChange || hasStructureChange;

    // 2. Phase 1: Automatic version snapshot (Rule 6) BEFORE mutating any manuscript files.
    const lastSaveAt = getLastSaveTime(archiveDir, msId);
    const isNewSitting = lastSaveAt === undefined || now - lastSaveAt >= sittingGapMs;
    const hadPriorContent = existingChapters.length > 0;
    let createdVersion = null;

    if (hasAnyChange && hadPriorContent && (isNewSitting || largeWordDrop)) {
      const preBuffers = new Map();
      for (const [n, read] of diskReadsByN.entries()) {
        if (existingByN.has(n)) preBuffers.set(n, read.buf);
      }
      createdVersion = await createVersionSnapshot(archiveDir, msId, {
        meta,
        chapterBuffers: preBuffers,
        name: null,
        auto: true,
        now,
      });
    }

    // 3. Collect files to move to `<archive>/.trash/` AFTER manuscript.json is written atomically.
    const filesToTrashAfterMeta = [];
    for (const ch of removedChapters) {
      const n = Number(ch.n);
      const read = diskReadsByN.get(n) || (await readChapterBytes(msDir, ch));
      if (read.exists && read.file) {
        filesToTrashAfterMeta.push(read.file);
      }
    }

    // 4. Write new/updated/renamed/restored chapter files atomically BEFORE writing manuscript.json.
    const nextChapters = [];
    const revs = {};
    let totalWords = 0;
    const activeFilesLower = new Set();

    for (const item of chapterItems) {
      const { n, title, summary, target } = item;
      const nn = formatChapterKey(n);
      const existing = existingByN.get(n) || null;
      const oldFile = existing && typeof existing.file === 'string' && existing.file ? existing.file : null;
      const targetFile = chapterFileName(n, title);
      const targetPath = safeResolve(msDir, targetFile);
      activeFilesLower.add(targetFile.normalize('NFC').toLowerCase());

      let chRev;
      let chWords;
      let editedNow = false;

      if (textsByN.has(n)) {
        const newText = textsByN.get(n);
        const newBuf = Buffer.from(newText, 'utf8');
        chRev = hashBytes(newBuf);
        chWords = wordCount(newText);

        const prevRead = diskReadsByN.get(n);
        const needsWrite =
          !prevRead ||
          !prevRead.exists ||
          prevRead.rev !== chRev ||
          !oldFile ||
          oldFile !== targetFile;

        if (needsWrite) {
          if (oldFile && oldFile !== targetFile && isSameFileName(oldFile, targetFile)) {
            await renameCaseOnly(msDir, oldFile, targetFile);
          }
          await atomicWriteFile(targetPath, newBuf);
          if (oldFile && !isSameFileName(oldFile, targetFile)) {
            filesToTrashAfterMeta.push(oldFile);
          }
        }
        editedNow = !prevRead || prevRead.rev !== chRev;
      } else if (existing) {
        // Untouched text for an existing chapter; avoid reading untouched files unless renaming or missing rev.
        const needsRename = oldFile && oldFile !== targetFile;
        if (needsRename) {
          const read = await readChapterBytes(msDir, existing);
          chRev = read.rev;
          chWords = wordCount(read.text);
          if (isSameFileName(oldFile, targetFile)) {
            await renameCaseOnly(msDir, oldFile, targetFile);
          } else {
            await atomicWriteFile(targetPath, read.buf);
            if (read.exists && read.file) {
              filesToTrashAfterMeta.push(read.file);
            }
          }
        } else if (typeof existing.rev === 'string' && typeof existing.words === 'number') {
          chRev = existing.rev;
          chWords = existing.words;
        } else {
          const read = await readChapterBytes(msDir, existing);
          chRev = read.rev;
          chWords = wordCount(read.text);
        }
      } else {
        // Chapter not currently active and not in `texts`:
        // If it was previously trashed, restore its exact words from trash; otherwise create an empty file.
        const trashed = await findLatestTrashedChapter(archiveDir, msId, n);
        const buf = trashed ? trashed.buf : Buffer.alloc(0);
        chRev = trashed ? trashed.rev : EMPTY_REV;
        chWords = wordCount(buf.toString('utf8'));
        await atomicWriteFile(targetPath, buf);
        editedNow = true;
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

    const nextN = await computeNextN(
      archiveDir,
      msId,
      meta,
      chapterItems.map((c) => c.n)
    );

    const updatedMeta = {
      ...meta,
      id: meta.id || msId,
      words: totalWords,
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

    if (typeof options.afterMetaWrite === 'function') {
      await options.afterMetaWrite({ updatedMeta, filesToTrashAfterMeta });
    }

    // 6. Move removed and superseded files into `<archive>/.trash/` (never unlink).
    for (const oldFile of filesToTrashAfterMeta) {
      if (!oldFile) continue;
      if (activeFilesLower.has(oldFile.normalize('NFC').toLowerCase())) continue;
      await trashChapterFile(archiveDir, msId, oldFile);
    }

    recordSaveTime(archiveDir, msId, now);

    return {
      manuscript: updatedMeta,
      revs,
      words: totalWords,
      ...(createdVersion ? { version: createdVersion } : {}),
    };
  });
}

/**
 * PATCH /api/manuscripts/:id
 * Body: `{ title?, byline?, targetWords?, dayTarget?, style?, beside? }`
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
    patch.title = body.title.trim();
  }

  if ('byline' in body) {
    if (body.byline !== null && typeof body.byline !== 'string') {
      throw httpError(400, 'byline must be a string or null.');
    }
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

  if ('style' in body) {
    if (body.style !== null && typeof body.style !== 'string') {
      throw httpError(400, 'style must be a string or null.');
    }
    patch.style = body.style;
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
      ...patch,
    };
    await atomicWriteJson(metaPath, updated);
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

    if (targetN !== null && !versionEntriesByN.has(targetN)) {
      throw httpError(404, `Chapter ${formatChapterKey(targetN)} is not in that version.`);
    }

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

    const filesToTrashAfterMeta = [];
    const activeFilesLower = new Set();

    if (targetN !== null) {
      // Single-chapter restore
      const vEntry = versionEntriesByN.get(targetN);
      const buf = loaded.buffersByN.get(targetN) || Buffer.alloc(0);
      const rev = hashBytes(buf);
      const words = wordCount(buf.toString('utf8'));
      const existing = existingByN.get(targetN) || null;
      const oldFile = existing && typeof existing.file === 'string' ? existing.file : null;
      const targetFile = chapterFileName(targetN, vEntry.title);
      const targetPath = safeResolve(msDir, targetFile);

      if (oldFile && oldFile !== targetFile && isSameFileName(oldFile, targetFile)) {
        await renameCaseOnly(msDir, oldFile, targetFile);
      }
      await atomicWriteFile(targetPath, buf);
      if (oldFile && !isSameFileName(oldFile, targetFile)) {
        filesToTrashAfterMeta.push(oldFile);
      }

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
        nextChapters.push(restoredChapter);
      }

      for (const ch of nextChapters) {
        if (ch && typeof ch.file === 'string') {
          activeFilesLower.add(ch.file.normalize('NFC').toLowerCase());
        }
      }

      const nextN = await computeNextN(archiveDir, msId, meta, [targetN]);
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
        const read = await readChapterBytes(msDir, ch);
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
        const words = wordCount(buf.toString('utf8'));
        totalWords += words;

        const existing = existingByN.get(n) || null;
        const oldFile = existing && typeof existing.file === 'string' ? existing.file : null;
        const targetFile = chapterFileName(n, vEntry.title);
        const targetPath = safeResolve(msDir, targetFile);
        activeFilesLower.add(targetFile.normalize('NFC').toLowerCase());

        if (oldFile && oldFile !== targetFile && isSameFileName(oldFile, targetFile)) {
          await renameCaseOnly(msDir, oldFile, targetFile);
        }
        await atomicWriteFile(targetPath, buf);
        if (oldFile && !isSameFileName(oldFile, targetFile)) {
          filesToTrashAfterMeta.push(oldFile);
        }

        const chapterEntry = {
          ...(existing || {}),
          id: formatChapterId(msId, n),
          manuscriptId: msId,
          n,
          title: typeof vEntry.title === 'string' ? vEntry.title : '',
          file: targetFile,
          part: vEntry.part !== undefined ? vEntry.part : 1,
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

      const nextN = await computeNextN(
        archiveDir,
        msId,
        meta,
        nextChapters.map((c) => c.n)
      );

      const updatedMeta = {
        ...meta,
        id: meta.id || msId,
        words: totalWords,
        parts: restoredParts,
        nextN,
        chapters: nextChapters,
      };
      delete updatedMeta.order;

      await atomicWriteJson(metaPath, updatedMeta);
    }

    for (const oldFile of filesToTrashAfterMeta) {
      if (!oldFile) continue;
      if (activeFilesLower.has(oldFile.normalize('NFC').toLowerCase())) continue;
      await trashChapterFile(archiveDir, msId, oldFile);
    }

    recordSaveTime(archiveDir, msId, now);
    return buildDraftResponse(archiveDir, msId);
  });
}
