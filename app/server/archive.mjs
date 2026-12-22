import fs from 'node:fs/promises';
import path from 'node:path';
import { cleanupStaleTempFiles, contentRevision, ensureDir } from './fs-atomic.mjs';
import { ensureCacheSyncProtection } from './sync/engine.mjs';
import {
  ArchiveIndex,
  retainArchiveIndex,
  releaseArchiveIndex,
  getActiveArchiveIndex,
  withArchiveIndex,
  closeArchiveIndex,
  closeAllArchiveIndexes,
  beginArchiveMutation,
  flushArchiveWatchChanges,
  endArchiveMutation,
  notifyArchiveChanged,
} from './index-db.mjs';

const ARCHIVE_DIRS = [
  'books',
  'notes',
  'manuscripts',
  'memory/yours',
  'memory/agents/claude',
  'memory/agents/codex',
  'memory/agents/antigravity',
  'summons',
];

export {
  ArchiveIndex,
  retainArchiveIndex,
  releaseArchiveIndex,
  getActiveArchiveIndex,
  withArchiveIndex,
  closeArchiveIndex,
  closeAllArchiveIndexes,
  beginArchiveMutation,
  flushArchiveWatchChanges,
  endArchiveMutation,
  notifyArchiveChanged,
};

async function safeReadDir(dirPath) {
  try {
    return await fs.readdir(dirPath, { withFileTypes: true });
  } catch (err) {
    if (err && err.code === 'ENOENT') return [];
    throw err;
  }
}

// Archives made before 21 December 2026 kept the person's own entries in memory/her. They are now in
// memory/yours. Every file is moved, none is overwritten or deleted, and a move cut short is finished
// the next time the archive opens.
async function moveOldMemoryFolder(base) {
  const from = path.join(base, 'memory', 'her');
  const to = path.join(base, 'memory', 'yours');
  const names = (await safeReadDir(from)).map((d) => d.name);
  if (names.length) await ensureDir(to);
  for (const name of names) {
    const { name: stem, ext } = path.parse(name);
    const taken = new Set((await safeReadDir(to)).map((d) => d.name.toLowerCase()));
    let free = name;
    for (let n = 2; taken.has(free.toLowerCase()); n++) free = `${stem}-${n}${ext}`;
    await fs.rename(path.join(from, name), path.join(to, free));
  }
  await fs.rmdir(from).catch(() => {});
}

const deferredCleanupTimers = new Map();

export function cancelDeferredTempCleanup(archiveDir) {
  const base = path.resolve(archiveDir);
  const t = deferredCleanupTimers.get(base);
  if (t) {
    clearTimeout(t);
    deferredCleanupTimers.delete(base);
  }
}

/**
 * Create the expected on-disk archive directory layout.
 */
export async function ensureArchiveLayout(archiveDir, { deferTempCleanup = false } = {}) {
  const base = path.resolve(archiveDir);
  await ensureDir(base);
  await moveOldMemoryFolder(base);
  await Promise.all(ARCHIVE_DIRS.map((rel) => ensureDir(path.join(base, rel))));
  await ensureCacheSyncProtection(base).catch(() => {});
  if (deferTempCleanup) {
    cancelDeferredTempCleanup(base);
    const t = setTimeout(() => {
      deferredCleanupTimers.delete(base);
      cleanupStaleTempFiles(base).catch(() => {});
    }, 2500);
    if (typeof t.unref === 'function') t.unref();
    deferredCleanupTimers.set(base, t);
  } else {
    cancelDeferredTempCleanup(base);
    await cleanupStaleTempFiles(base).catch(() => {});
  }
  return base;
}

function attachChapterRevisions(data) {
  if (!data || !Array.isArray(data.manuscripts)) return data;
  for (const ms of data.manuscripts) {
    if (!ms || !Array.isArray(ms.chapters)) continue;
    for (const ch of ms.chapters) {
      if (!ch || typeof ch !== 'object' || 'revision' in ch) continue;
      ch.revision = ch.file ? contentRevision(typeof ch.rawText === 'string' ? ch.rawText : '') : null;
    }
  }
  return data;
}

/**
 * Load the archive via the SQLite cache (<archive>/.alexandria/index.db),
 * incrementally syncing any plain files that changed on disk.
 * Pass `{ includeBlocks: false }` to load chapter metadata without chapter text.
 */
export async function loadArchive(archiveDir, { includeBlocks = true, includeTexts = true, sync = true, forceSync = false } = {}) {
  return withArchiveIndex(archiveDir, async (idx) => {
    if (sync) {
      await idx.sync({ force: forceSync });
    }
    const data = await idx.loadArchiveDataAsync({ includeBlocks, includeTexts });
    return attachChapterRevisions(data);
  });
}

/**
 * Return archive health summary and real collection counts directly from the SQLite index.
 */
export async function getArchiveHealth(archiveDir) {
  return withArchiveIndex(archiveDir, async (idx) => {
    await idx.sync();
    const health = idx.getHealth();
    const indexing = idx.getIndexingState();
    if (indexing.active) health.indexing = indexing;
    return health;
  });
}

/**
 * Load a single chapter text (with blocks, footnotes, annotations, prevId, nextId) on demand.
 */
export async function getTextById(archiveDir, textId) {
  return withArchiveIndex(archiveDir, async (idx) => {
    await idx.sync();
    const hit = idx.getTextById(textId);
    if (hit) return hit;
    if (idx.isColdIndexing()) {
      return idx.readTextFromDiskAsync(textId);
    }
    return null;
  });
}

/**
 * Load multiple chapter texts by id in a single index pass.
 */
export async function getTextsByIds(archiveDir, ids) {
  return withArchiveIndex(archiveDir, async (idx) => {
    await idx.sync();
    const hits = idx.getTextsByIds(ids);
    if (idx.isColdIndexing() && Array.isArray(ids) && hits.length < ids.length) {
      const found = new Set(hits.map((t) => t.id));
      for (const id of ids) {
        if (!found.has(id)) {
          const fallback = await idx.readTextFromDiskAsync(id);
          if (fallback) hits.push(fallback);
        }
      }
    }
    return hits;
  });
}

/**
 * Search chapters by name across book title/short and chapter title/short (for Go to).
 */
export async function searchTextsByName(archiveDir, q, opts = {}) {
  return withArchiveIndex(archiveDir, async (idx) => {
    await idx.sync();
    return idx.searchTextsByName(q, opts);
  });
}

/**
 * Load the ordered chapter list for a work (without blocks by default).
 */
export async function getWorkTexts(archiveDir, workId, { includeBlocks = false } = {}) {
  return withArchiveIndex(archiveDir, async (idx) => {
    await idx.sync();
    if (idx.isColdIndexing() && !idx.isWorkFullyIndexed(workId)) {
      return idx.readWorkTextsFromDiskAsync(workId, { includeBlocks });
    }
    const texts = idx.getWorkTexts(workId, { includeBlocks });
    if (texts.length === 0 && idx.isColdIndexing()) {
      return idx.readWorkTextsFromDiskAsync(workId, { includeBlocks });
    }
    return texts;
  });
}

/**
 * Load a single work's metadata by id.
 */
export async function getWorkById(archiveDir, workId) {
  return withArchiveIndex(archiveDir, async (idx) => {
    await idx.sync();
    const work = idx.getWorkById(workId);
    if (!work && idx.isColdIndexing()) {
      return idx.readWorkFromDiskAsync(workId);
    }
    return work;
  });
}

/**
 * List metadata for linked notes under memory/notes/** (without reading note bodies).
 */
export async function getLinkedNotes(archiveDir, opts = {}) {
  return withArchiveIndex(archiveDir, async (idx) => {
    await idx.sync();
    return idx.getLinkedNotes(opts);
  });
}

/**
 * Return metadata, forward links, and backlinks for one linked note.
 */
export async function getLinkedNoteById(archiveDir, noteId) {
  return withArchiveIndex(archiveDir, async (idx) => {
    await idx.sync();
    const note = idx.getLinkedNoteById(noteId);
    if (!note) return null;
    return {
      ...note,
      links: idx.getNoteLinks(noteId),
      backlinks: idx.getNoteBacklinks(noteId),
    };
  });
}
