// Shared archive metadata (`archive.json`) used across synced computers to record
// whether archive settings exist before all folders finish arriving on a new machine.
import fs from 'node:fs/promises';
import path from 'node:path';
import { atomicWriteJson, readJsonIfExists, safeResolve } from '../fs-atomic.mjs';
import { detectCloudPlaceholder, detectGitConflictMarkers, parseConflictFilename } from './names.mjs';

export const ARCHIVE_META_REL = 'archive.json';
const ARCHIVE_META_NAME = 'archive.json';
const RULES_DIR = 'privacy';
const RULES_NAME = 'exclusions.json';

const isObject = (x) => Boolean(x) && typeof x === 'object' && !Array.isArray(x);

function countOf(doc) {
  const n = doc?.settings?.count;
  return typeof n === 'number' && Number.isFinite(n) && n >= 0 ? Math.floor(n) : 0;
}

/** Combine two archive metadata files deterministically, keeping the larger count and newer timestamp. */
export function joinArchiveMeta(one, other) {
  const a = isObject(one) ? one : {};
  const b = isObject(other) ? other : {};
  const updated = [a.settings?.updated, b.settings?.updated]
    .filter((d) => typeof d === 'string' && d)
    .sort()
    .at(-1) || null;
  return {
    ...b,
    ...a,
    version: 1,
    settings: {
      count: Math.max(countOf(a), countOf(b)),
      ...(updated ? { updated } : {}),
    },
  };
}

/**
 * Read `<archive>/archive.json` (combining any conflict copies beside it).
 * Returns `{ doc, incomplete }` where `incomplete` is true if `archive.json` is a placeholder or half-written.
 */
export async function readArchiveMetaState(archiveDir) {
  const base = path.resolve(archiveDir);
  const entries = await fs.readdir(base, { withFileTypes: true }).catch(() => []);
  const names = entries.filter((e) => e.isFile()).map((e) => e.name);
  const beside = names.includes(ARCHIVE_META_NAME) ? names : [...names, ARCHIVE_META_NAME];

  let doc = null;
  let incomplete = false;

  for (const name of names) {
    const abs = path.join(base, name);
    const st = await fs.stat(abs).catch(() => null);
    const placeholder = detectCloudPlaceholder(name, st);
    if (placeholder && placeholder.originalName.toLowerCase() === ARCHIVE_META_NAME) {
      incomplete = true;
      continue;
    }
    const isMain = name === ARCHIVE_META_NAME;
    const isCopy = !isMain && name.toLowerCase().endsWith('.json')
      && parseConflictFilename(name, beside, { allowAmbiguous: true })?.originalName === ARCHIVE_META_NAME;
    if (!isMain && !isCopy) continue;
    try {
      const raw = await fs.readFile(abs, 'utf8');
      const parsed = JSON.parse(raw.replace(/^\uFEFF/, ''));
      if (!isObject(parsed)) {
        incomplete = true;
        continue;
      }
      doc = doc ? joinArchiveMeta(doc, parsed) : parsed;
    } catch {
      incomplete = true;
    }
  }

  return { doc, incomplete };
}

/** Record the current settings entry count in `<archive>/archive.json`. */
export async function writeArchiveSettingsMark(archiveDir, count) {
  const base = path.resolve(archiveDir);
  const filePath = safeResolve(base, ARCHIVE_META_REL);
  const existing = await readJsonIfExists(filePath, null).catch(() => null);
  const cleanCount = typeof count === 'number' && Number.isFinite(count) && count > 0 ? Math.floor(count) : 0;
  if (!existing && cleanCount === 0) return;
  if (isObject(existing) && countOf(existing) === cleanCount && existing.version === 1 && existing.settings) return;
  const next = {
    ...(isObject(existing) ? existing : {}),
    version: 1,
    settings: {
      count: cleanCount,
      updated: new Date().toISOString(),
    },
  };
  await atomicWriteJson(filePath, next);
}

/**
 * Inspect whether the archive's settings file (`privacy/exclusions.json`) is still arriving on a syncing
 * or first-start computer. Returns `false` for a wholly new local archive that has never created settings.
 */
export async function settingsPending(archiveDir) {
  const base = path.resolve(archiveDir);
  const privDir = safeResolve(base, RULES_DIR);
  const privEntries = await fs.readdir(privDir, { withFileTypes: true }).catch(() => []);
  const privNames = privEntries.filter((e) => e.isFile()).map((e) => e.name);
  const beside = privNames.includes(RULES_NAME) ? privNames : [...privNames, RULES_NAME];

  let hasValidRules = false;
  let hasMainPlaceholderOrBad = false;

  for (const name of privNames) {
    const abs = path.join(privDir, name);
    const st = await fs.stat(abs).catch(() => null);
    const placeholder = detectCloudPlaceholder(name, st);
    if (placeholder && placeholder.originalName.toLowerCase() === RULES_NAME) {
      hasMainPlaceholderOrBad = true;
      continue;
    }
    const isMain = name === RULES_NAME;
    const isCopy = !isMain && name.toLowerCase().endsWith('.json')
      && parseConflictFilename(name, beside, { allowAmbiguous: true })?.originalName === RULES_NAME;
    if (!isMain && !isCopy) continue;
    try {
      const raw = (await fs.readFile(abs, 'utf8')).replace(/^\uFEFF/, '');
      let ok = false;
      try {
        ok = isObject(JSON.parse(raw));
      } catch {
        const markers = isMain ? detectGitConflictMarkers(raw) : null;
        if (markers) {
          ok = isObject(JSON.parse(markers.oursText)) && isObject(JSON.parse(markers.theirsText));
        }
      }
      if (ok) hasValidRules = true;
      else if (isMain) hasMainPlaceholderOrBad = true;
    } catch {
      if (isMain) hasMainPlaceholderOrBad = true;
    }
  }

  if (hasMainPlaceholderOrBad) return true;
  if (hasValidRules) return false;

  // Settings file is absent: distinguish a syncing archive from a wholly new local archive.
  const meta = await readArchiveMetaState(base);
  if (meta.incomplete || countOf(meta.doc) > 0) return true;

  // Check whether the archive has active placeholders, incomplete sync files, or remote peers.
  const { reconcileSyncArchive } = await import('./engine.mjs');
  const { status } = await reconcileSyncArchive(base, { autoMerge: false, cleanCache: false });
  if ((status.placeholders?.length || 0) > 0 || (status.incomplete?.length || 0) > 0) return true;
  if ((status.peers?.length || 0) > 0) return true;

  return false;
}
