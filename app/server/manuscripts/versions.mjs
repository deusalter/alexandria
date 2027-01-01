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
import { closeAsThen } from '../notes/privacy.mjs';
import { FIRST, numberingOf } from './chapter-numbers.mjs';
import { takenAway } from '../written-over.mjs';
import {
  assertManuscriptId,
  assertPlainObject,
  assertVersionId,
  chapterFileName,
  discoverUnlistedChapters,
  formatChapterKey,
  hashBytes,
  listDirSafe,
  manuscriptDir,
  manuscriptMetaPath,
  manuscriptVersionsDir,
  manuscriptVersionsTextDir,
  readChapterBytes,
  withManuscriptLock,
} from './paths.mjs';
import { wordsIn } from '../../ui/studio/count.js';
import { loadSnaps, readSnap, rememberSnap } from '../../ui/desk/carry.js';

export const SITTING_GAP_MS = 30 * 60 * 1000; // 30 minutes
export const LARGE_DELETE_WORDS = 200;
const LARGE_DELETE_LETTERS = 1000; // as much in letters, for what other words take the place of, and where nothing stands between words
const FEW_LINES = 60;
/**
 * Whether a save takes so much of a chapter away that the draft is kept as it was: some 200 words, or a few lines that were
 * more than half of the chapter. What is written in their place does not make up for them.
 */
export function takesMuch(was, now) {
  if (wordsIn(was) - wordsIn(now) > LARGE_DELETE_WORDS) return true;
  const gone = takenAway(was, now);
  return gone >= LARGE_DELETE_LETTERS || (gone >= FEW_LINES && gone * 2 > takenAway(was, ''));
}

/**
 * In-memory sitting tracker: maps resolved manuscript directory -> last save timestamp (ms).
 * Starts empty when the server boots, so the first change since server start triggers
 * an automatic sitting version.
 */
const lastSaveTimes = new Map();

function sittingKey(archiveDir, msId) {
  const dir = manuscriptDir(archiveDir, msId);
  return process.platform === 'win32' ? dir.toLowerCase() : dir;
}

export function getLastSaveTime(archiveDir, msId) {
  return lastSaveTimes.get(sittingKey(archiveDir, msId));
}

export function recordSaveTime(archiveDir, msId, ts = Date.now()) {
  lastSaveTimes.set(sittingKey(archiveDir, msId), ts);
}

export function setLastSaveTimeForTest(archiveDir, msId, ts) {
  const key = sittingKey(archiveDir, msId);
  if (ts === undefined || ts === null) {
    lastSaveTimes.delete(key);
  } else {
    lastSaveTimes.set(key, ts);
  }
}

export function clearSittingState() {
  lastSaveTimes.clear();
}

export function versionSummary(v) {
  return {
    id: v.id,
    at: v.at,
    name: v.name ?? null,
    auto: Boolean(v.auto),
    words: typeof v.words === 'number' ? v.words : 0,
    chapters: typeof v.chapters === 'number' ? v.chapters : Array.isArray(v.entries) ? v.entries.length : 0,
  };
}

/**
 * Derive a normalized `order` array from `manuscript.json` (`parts: [{ n, title }]`
 * and `chapters: [...]` where each chapter has `part: <n> | null`).
 * - Chapters before the first part have `part: null` (or no matching part) and appear first.
 * - Each part appears in `parts` order followed by its chapters in `chapters` array order.
 * - Older archives with `parts: []` and `ch.part: 1` emit all chapters in `chapters` array order.
 */
export function deriveOrderFromMeta(meta) {
  const chapters = Array.isArray(meta.chapters) ? meta.chapters : [];
  const rawParts = Array.isArray(meta.parts) ? meta.parts : [];

  const toChapterOrderItem = (ch) => {
    const item = {
      n: Number(ch.n),
      title: typeof ch.title === 'string' ? ch.title : `Chapter ${ch.n}`,
    };
    if (typeof ch.summary === 'string' && ch.summary !== '') item.summary = ch.summary;
    if (typeof ch.target === 'number' && Number.isFinite(ch.target)) item.target = ch.target;
    return item;
  };

  const parts = [];
  const partKeySet = new Set();
  for (const p of rawParts) {
    if (!p || typeof p !== 'object') continue;
    const pNum = p.n ?? p.part ?? p.id;
    if (pNum === undefined || pNum === null) continue;
    const key = String(pNum);
    if (partKeySet.has(key)) continue;
    partKeySet.add(key);
    parts.push({ n: pNum, title: typeof p.title === 'string' ? p.title : '' });
  }

  if (parts.length === 0) {
    return chapters
      .filter((ch) => ch && typeof ch === 'object')
      .map(toChapterOrderItem);
  }

  const order = [];
  const chaptersByPart = new Map();
  const unpartedBefore = [];
  const orphanParted = [];
  let seenParted = false;

  for (const ch of chapters) {
    if (!ch || typeof ch !== 'object') continue;
    const hasPart = ch.part !== undefined && ch.part !== null;
    if (!hasPart) {
      if (!seenParted) unpartedBefore.push(ch);
      else orphanParted.push(ch);
      continue;
    }
    const key = String(ch.part);
    if (partKeySet.has(key)) {
      seenParted = true;
      if (!chaptersByPart.has(key)) chaptersByPart.set(key, []);
      chaptersByPart.get(key).push(ch);
    } else {
      orphanParted.push(ch);
    }
  }

  for (const ch of unpartedBefore) order.push(toChapterOrderItem(ch));
  for (const p of parts) {
    order.push({ part: p.n, title: p.title });
    const list = chaptersByPart.get(String(p.n)) || [];
    for (const ch of list) order.push(toChapterOrderItem(ch));
  }
  for (const ch of orphanParted) order.push(toChapterOrderItem(ch));

  return order;
}

/**
 * Store a chapter's exact bytes once under `versions/text/<nn>-<hash>.md`.
 * If a file with the same content already exists, it is reused without rewriting.
 */
export async function storeVersionText(archiveDir, msId, n, buf) {
  const textDir = manuscriptVersionsTextDir(archiveDir, msId);
  await ensureDir(textDir);

  const rawBuf = Buffer.isBuffer(buf) ? buf : Buffer.from(String(buf ?? ''), 'utf8');
  const rev = hashBytes(rawBuf);
  const nn = formatChapterKey(n);
  const shortFile = `${nn}-${rev.slice(0, 16)}.md`;
  const shortPath = safeResolve(textDir, shortFile);

  try {
    const existing = await fs.readFile(shortPath);
    if (hashBytes(existing) === rev) {
      return { textFile: shortFile, rev };
    }
    // Extremely unlikely 64-bit prefix collision: fall back to full 64-char hash.
    const fullFile = `${nn}-${rev}.md`;
    const fullPath = safeResolve(textDir, fullFile);
    try {
      const existingFull = await fs.readFile(fullPath);
      if (hashBytes(existingFull) === rev) {
        return { textFile: fullFile, rev };
      }
    } catch (err) {
      if (!err || err.code !== 'ENOENT') throw err;
    }
    await atomicWriteFile(fullPath, rawBuf);
    return { textFile: fullFile, rev };
  } catch (err) {
    if (!err || err.code !== 'ENOENT') throw err;
  }

  await atomicWriteFile(shortPath, rawBuf);
  return { textFile: shortFile, rev };
}

const SNAP_HASH = /^[0-9a-f]{16}$/;

/** Stores normalized snapshot text once under `versions/text/snap-<hash>.md` and remembers it in memory. */
export async function storeSnapText(archiveDir, msId, text) {
  if (typeof text !== 'string') return null;
  const h = rememberSnap(text);
  const textDir = manuscriptVersionsTextDir(archiveDir, msId);
  await ensureDir(textDir);
  const snapPath = safeResolve(textDir, `snap-${h}.md`);
  try {
    await fs.access(snapPath);
    return h;
  } catch (err) {
    if (!err || err.code !== 'ENOENT') throw err;
  }
  await atomicWriteFile(snapPath, Buffer.from(text, 'utf8'));
  return h;
}

/** Loads any disk-stored snapshots for `hashes` under `versions/text/snap-<hash>.md` into memory and returns `{ [hash]: text }`. */
export async function readSnapTexts(archiveDir, msId, hashes) {
  const out = {};
  const unique = [...new Set([...(hashes || [])].filter((h) => typeof h === 'string' && SNAP_HASH.test(h)))];
  if (!unique.length) return out;
  const textDir = manuscriptVersionsTextDir(archiveDir, msId);
  await Promise.all(unique.map(async (h) => {
    const cached = readSnap(h);
    if (cached !== null) { out[h] = cached; return; }
    try {
      const raw = await fs.readFile(safeResolve(textDir, `snap-${h}.md`), 'utf8');
      out[h] = raw;
    } catch (err) {
      if (err && err.code !== 'ENOENT') throw err;
    }
  }));
  loadSnaps(out);
  return out;
}

async function allocateVersionId(versionsDir, nowMs) {
  const baseId = new Date(nowMs)
    .toISOString()
    .replace(/\.\d{3}Z$/, 'Z')
    .replace(/:/g, '-');
  let candidate = baseId;
  let seq = 0;
  while (true) {
    const p = safeResolve(versionsDir, `${candidate}.json`);
    try {
      await fs.access(p);
      seq += 1;
      candidate = `${baseId}-${String(seq).padStart(2, '0')}`;
    } catch (err) {
      if (err && err.code === 'ENOENT') return candidate;
      throw err;
    }
  }
}

/**
 * Capture a version snapshot of the manuscript state (order + every chapter's exact bytes).
 * Caller must already hold the per-manuscript lock.
 */
/** The version of the last twenty that has every chapter as these are: Undo and Redo go through the same texts again and again. */
async function sameVersion(versionsDir, entries, order) {
  const same = (x) => JSON.stringify([x.entries, x.order]), now = same({ entries, order });
  const last = (await listDirSafe(versionsDir)).filter((d) => d.isFile() && /^[^.].*\.json$/.test(d.name)).map((d) => d.name).sort().slice(-20);
  for (const name of last.reverse()) {
    const version = await readJsonIfExists(safeResolve(versionsDir, name), null).catch(() => null);
    if (version && same(version) === now) return version;
  }
  return null;
}

/** once: when a version says the same already, that one is given, marked `there`. */
export async function createVersionSnapshot(
  archiveDir,
  msId,
  { meta, chapterBuffers = null, unlistedChapters = null, name = null, auto = false, once = false, now = Date.now() }
) {
  const msDir = manuscriptDir(archiveDir, msId);
  const versionsDir = manuscriptVersionsDir(archiveDir, msId);
  await ensureDir(versionsDir);

  const declaredChapters = Array.isArray(meta.chapters) ? meta.chapters : [];
  const order = deriveOrderFromMeta(meta);
  const dirEntries = await listDirSafe(msDir);
  const usedMdFiles = new Set();

  const entries = [];
  let totalWords = 0;

  for (const ch of declaredChapters) {
    if (!ch || typeof ch !== 'object') continue;
    const n = Number(ch.n);
    const nn = formatChapterKey(n);
    let buf;
    if (chapterBuffers && chapterBuffers.has(n)) {
      buf = chapterBuffers.get(n);
      if (typeof ch.file === 'string' && ch.file) usedMdFiles.add(ch.file);
    } else {
      const read = await readChapterBytes(msDir, ch, dirEntries, declaredChapters);
      buf = read.buf;
      if (read.exists && read.file) usedMdFiles.add(read.file);
    }
    const { textFile, rev } = await storeVersionText(archiveDir, msId, n, buf);
    const words = wordsIn(buf.toString('utf8'));
    totalWords += words;

    entries.push({
      n,
      nn,
      title: typeof ch.title === 'string' ? ch.title : '',
      file: typeof ch.file === 'string' && ch.file ? ch.file : chapterFileName(n, ch.title),
      textFile,
      rev,
      words,
      part: ch.part !== undefined ? ch.part : null,
      summary: typeof ch.summary === 'string' ? ch.summary : '',
      ...(typeof ch.target === 'number' && Number.isFinite(ch.target) ? { target: ch.target } : {}),
    });
  }

  // Also include any hand-added (unlisted) chapter files on disk so their words are preserved in snapshots.
  const mdFiles = dirEntries
    .filter((d) => d.isFile() && d.name.toLowerCase().endsWith('.md'))
    .map((d) => d.name)
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }));
  const unlisted =
    Array.isArray(unlistedChapters)
      ? unlistedChapters
      : await discoverUnlistedChapters(
          archiveDir,
          msId,
          msDir,
          declaredChapters,
          usedMdFiles,
          mdFiles,
          typeof meta.nextN === 'number' ? meta.nextN : 1
        );

  for (const u of unlisted) {
    const buf = chapterBuffers && chapterBuffers.has(u.n) ? chapterBuffers.get(u.n) : u.buf;
    const { textFile, rev } = await storeVersionText(archiveDir, msId, u.n, buf);
    const words = wordsIn(buf.toString('utf8'));
    totalWords += words;

    entries.push({
      n: u.n,
      nn: u.nn,
      title: u.title,
      file: u.file,
      textFile,
      rev,
      words,
      part: null,
      summary: '',
    });
    order.push({ n: u.n, title: u.title });
  }

  const there = once && (await sameVersion(versionsDir, entries, order));
  if (there) return { ...versionSummary(there), there: true };

  const id = await allocateVersionId(versionsDir, now);
  const at = new Date(now).toISOString();
  const normalizedName =
    typeof name === 'string' && name.trim().length > 0 ? name.trim() : null;

  const record = {
    id,
    at,
    name: normalizedName,
    auto: Boolean(auto),
    words: totalWords,
    chapters: entries.length,
    ...(numberingOf(meta) === FIRST ? {} : { numbering: meta.numbering }),
    order,
    entries,
  };

  await atomicWriteJson(safeResolve(versionsDir, `${id}.json`), record);
  return versionSummary(record);
}

/**
 * GET /api/manuscripts/:id/versions
 * Returns `[{ id, at, name, auto, words, chapters }]`, newest first.
 */
export async function listVersions(archiveDir, msId) {
  assertManuscriptId(msId);
  const meta = await readJsonIfExists(manuscriptMetaPath(archiveDir, msId), null);
  if (!meta) {
    throw httpError(404, 'Manuscript not found.');
  }

  const versionsDir = manuscriptVersionsDir(archiveDir, msId);
  const dirEntries = await listDirSafe(versionsDir);
  const items = [];

  for (const entry of dirEntries) {
    if (!entry.isFile() || !entry.name.endsWith('.json') || entry.name.startsWith('.')) continue;
    let raw;
    try {
      raw = await readJsonIfExists(safeResolve(versionsDir, entry.name), null);
    } catch {
      continue;
    }
    if (!raw || typeof raw !== 'object' || typeof raw.id !== 'string') continue;
    items.push(versionSummary(raw));
  }

  items.sort((a, b) => {
    if (a.at !== b.at) return a.at < b.at ? 1 : -1;
    if (a.id !== b.id) return a.id < b.id ? 1 : -1;
    return 0;
  });

  return items;
}

/**
 * POST /api/manuscripts/:id/versions
 * Body: `{ name? }` -> `{ version }`
 */
export async function createNamedVersion(archiveDir, msId, body = {}, options = {}) {
  assertManuscriptId(msId);
  if (body !== undefined && body !== null) {
    assertPlainObject(body, 'Request body');
  }
  const rawName = body && body.name !== undefined ? body.name : null;
  if (rawName !== null && typeof rawName !== 'string') {
    throw httpError(400, 'Version name must be a string.');
  }

  return withManuscriptLock(archiveDir, msId, async () => {
    const meta = await readJsonIfExists(manuscriptMetaPath(archiveDir, msId), null);
    if (!meta) {
      throw httpError(404, 'Manuscript not found.');
    }
    // The page is about to bring back words of that version, all of them or those of chapter `n`.
    if (body?.before) await closeAsIn(archiveDir, msId, await loadVersionFull(archiveDir, msId, body.before), body.n);
    const version = await createVersionSnapshot(archiveDir, msId, {
      meta,
      name: rawName,
      auto: false,
      now: options.now ?? Date.now(),
    });
    return { version };
  });
}

/**
 * Internal helper: load a full version record plus exact raw Buffers for each chapter.
 */
export async function loadVersionFull(archiveDir, msId, versionId) {
  assertManuscriptId(msId);
  assertVersionId(versionId);

  const meta = await readJsonIfExists(manuscriptMetaPath(archiveDir, msId), null);
  if (!meta) {
    throw httpError(404, 'Manuscript not found.');
  }

  const versionsDir = manuscriptVersionsDir(archiveDir, msId);
  const versionPath = safeResolve(versionsDir, `${versionId}.json`);
  const record = await readJsonIfExists(versionPath, null);
  if (!record || typeof record !== 'object') {
    throw httpError(404, 'Version not found.');
  }

  const textDir = manuscriptVersionsTextDir(archiveDir, msId);
  const entries = Array.isArray(record.entries) ? record.entries : [];
  const texts = {};
  const buffersByN = new Map();

  for (const ch of entries) {
    if (!ch || typeof ch !== 'object') continue;
    const n = Number(ch.n);
    const nn = formatChapterKey(n);
    const textFile = typeof ch.textFile === 'string' && ch.textFile ? path.basename(ch.textFile) : null;
    let buf = Buffer.alloc(0);
    if (textFile) {
      const fullPath = safeResolve(textDir, textFile);
      try {
        buf = await fs.readFile(fullPath);
      } catch (err) {
        if (!err || err.code !== 'ENOENT') throw err;
        throw httpError(500, `Version text file is missing for chapter ${nn}.`);
      }
    }
    const rev = hashBytes(buf);
    buffersByN.set(n, buf);
    texts[nn] = { text: buf.toString('utf8'), rev };
  }

  const order = Array.isArray(record.order) ? record.order : [];

  return {
    record,
    version: versionSummary(record),
    order,
    texts,
    entries,
    buffersByN,
  };
}

/** What was closed to agents in a version is closed before its words come back, under whatever numbers: all of them, or chapter `n`. */
export const closeAsIn = (archiveDir, msId, { record, entries }, n = null) =>
  closeAsThen(archiveDir, msId, numberingOf(record), entries.filter((e) => n == null || Number(e.n) === Number(n)).map((e) => ({ was: formatChapterKey(e.n), now: formatChapterKey(e.n), label: e.title })));

/**
 * GET /api/manuscripts/:id/versions/:v
 * Returns `{ version, order, texts }`.
 */
export async function getVersion(archiveDir, msId, versionId) {
  const { version, order, texts } = await loadVersionFull(archiveDir, msId, versionId);
  return { version, order, texts };
}
