// The last picture of each graph, as it opens: it stands there while the graph is being drawn again.
// Keyed by graph, theme, light, and drawing version so another theme's or older version's picture never shows.
// A cache: delete <archive>/.alexandria/graph/ and you see your books in pencil once more, until each graph has been drawn.
import fs from 'node:fs/promises';
import path from 'node:path';
import { atomicWriteFile, ensureDir } from './fs-atomic.mjs';
import { httpError } from './http.mjs';
import { INDEX_DIR_NAME } from './index-db.mjs';

export const MOST_BYTES = 4 * 1024 * 1024;
export const SIGHT_VERSION = 2;
const MAX_PER_GRAPH = 4;

const GRAPHS = new Set(['atlas', 'celestial', 'cloisonne', 'murmuration', 'pixelfield', 'planet']);
const THEMES = new Set([
  'mordant',
  'zwischenraum',
  'proof',
  'habitus',
  'engine',
  'legenda',
  'glossa',
  'fairsheet',
  'selvedge',
  'tacet',
  'lucubration',
]);

const LEGACY_JPG = /^(atlas|celestial|cloisonne|murmuration|pixelfield|planet)-(day|night)\.jpg$/;

function fileOf(archiveDir, graph, theme, light) {
  if (!GRAPHS.has(graph)) throw httpError(400, 'There is no such graph.');
  if (!THEMES.has(theme)) throw httpError(400, 'There is no such theme.');
  if (!['day', 'night'].includes(light)) throw httpError(400, 'There is no such light.');
  return path.join(archiveDir, INDEX_DIR_NAME, 'graph', `${graph}-${theme}-${light}-v${SIGHT_VERSION}.jpg`);
}
const isJpeg = (bytes) => bytes?.length > 4 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;

async function pruneCache(dir, graph, keepName) {
  const entries = await fs.readdir(dir).catch(() => []);
  const currentRx = new RegExp(`^${graph}-[a-z]+-(day|night)-v${SIGHT_VERSION}\\.jpg$`);
  const kept = [];
  for (const name of entries) {
    if (!name.endsWith('.jpg')) continue;
    // Remove legacy unversioned names (for any graph) and older versions for this graph.
    if (LEGACY_JPG.test(name) || (name.startsWith(`${graph}-`) && !currentRx.test(name))) {
      await fs.unlink(path.join(dir, name)).catch(() => {});
      continue;
    }
    if (currentRx.test(name)) {
      const full = path.join(dir, name);
      const st = await fs.stat(full).catch(() => null);
      if (st) kept.push({ name, full, mtime: name === keepName ? Infinity : st.mtimeMs });
    }
  }
  if (kept.length > MAX_PER_GRAPH) {
    kept.sort((a, b) => b.mtime - a.mtime);
    for (const extra of kept.slice(MAX_PER_GRAPH)) {
      await fs.unlink(extra.full).catch(() => {});
    }
  }
}

/** The bytes of it, or null when there is none for this graph, theme, light, and drawing version. */
export async function lastSight(archiveDir, graph, theme, light, version) {
  const file = fileOf(archiveDir, graph, theme, light);
  if (version != null && version !== '' && String(version) !== String(SIGHT_VERSION)) return null;
  const bytes = await fs.readFile(file).catch(() => null);
  return isJpeg(bytes) ? bytes : null;
}

export async function keepSight(archiveDir, graph, theme, light, bytes, version) {
  const file = fileOf(archiveDir, graph, theme, light);
  if (version != null && version !== '' && String(version) !== String(SIGHT_VERSION)) {
    throw httpError(400, 'Outdated sight version.');
  }
  if (!isJpeg(bytes)) throw httpError(415, 'It is not a JPEG picture.');
  const dir = path.dirname(file);
  await ensureDir(dir);
  await atomicWriteFile(file, bytes);
  await pruneCache(dir, graph, path.basename(file));
}
