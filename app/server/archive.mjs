import path from 'node:path';
import { ensureDir } from './fs-atomic.mjs';
import {
  ArchiveIndex,
  retainArchiveIndex,
  releaseArchiveIndex,
  getActiveArchiveIndex,
  withArchiveIndex,
  closeArchiveIndex,
  closeAllArchiveIndexes,
  notifyArchiveChanged,
} from './index-db.mjs';

const ARCHIVE_DIRS = [
  'books',
  'notes',
  'manuscripts',
  'memory/her',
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
  notifyArchiveChanged,
};

/**
 * Create the expected on-disk archive directory layout.
 */
export async function ensureArchiveLayout(archiveDir) {
  const base = path.resolve(archiveDir);
  await ensureDir(base);
  await Promise.all(ARCHIVE_DIRS.map((rel) => ensureDir(path.join(base, rel))));
  return base;
}

/**
 * Load the archive via the SQLite cache (<archive>/.alexandria/index.db),
 * incrementally syncing any plain files that changed on disk.
 * Pass `{ includeBlocks: false }` to load chapter metadata without chapter text.
 */
export async function loadArchive(archiveDir, { includeBlocks = true, sync = true, forceSync = false } = {}) {
  return withArchiveIndex(archiveDir, async (idx) => {
    if (sync) {
      await idx.sync({ force: forceSync });
    }
    return idx.loadArchiveData({ includeBlocks });
  });
}

/**
 * Return archive health summary and real collection counts directly from the SQLite index.
 */
export async function getArchiveHealth(archiveDir) {
  return withArchiveIndex(archiveDir, async (idx) => {
    await idx.sync();
    return idx.getHealth();
  });
}

/**
 * Load a single chapter text (with blocks, footnotes, prevId, nextId) on demand.
 */
export async function getTextById(archiveDir, textId) {
  return withArchiveIndex(archiveDir, async (idx) => {
    await idx.sync();
    return idx.getTextById(textId);
  });
}

/**
 * Load multiple chapter texts by id in a single index pass.
 */
export async function getTextsByIds(archiveDir, ids) {
  return withArchiveIndex(archiveDir, async (idx) => {
    await idx.sync();
    return idx.getTextsByIds(ids);
  });
}

/**
 * Load the ordered chapter list for a work (without blocks by default).
 */
export async function getWorkTexts(archiveDir, workId, { includeBlocks = false } = {}) {
  return withArchiveIndex(archiveDir, async (idx) => {
    await idx.sync();
    return idx.getWorkTexts(workId, { includeBlocks });
  });
}

/**
 * Load a single work's metadata by id.
 */
export async function getWorkById(archiveDir, workId) {
  return withArchiveIndex(archiveDir, async (idx) => {
    await idx.sync();
    return idx.getWorkById(workId);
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
