// The last picture of each graph, as it opens: it stands there while the graph is being drawn again. A cache: delete
// <archive>/.alexandria/graph/ and you see your books in pencil once more, until each graph has been drawn.
import fs from 'node:fs/promises';
import path from 'node:path';
import { atomicWriteFile, ensureDir } from './fs-atomic.mjs';
import { httpError } from './http.mjs';
import { INDEX_DIR_NAME } from './index-db.mjs';

export const MOST_BYTES = 4 * 1024 * 1024;
const GRAPHS = new Set(['atlas', 'celestial', 'cloisonne', 'murmuration', 'pixelfield', 'planet']);

function fileOf(archiveDir, graph, light) {
  if (!GRAPHS.has(graph) || !['day', 'night'].includes(light)) throw httpError(400, 'There is no such graph.');
  return path.join(archiveDir, INDEX_DIR_NAME, 'graph', `${graph}-${light}.jpg`);
}
const isJpeg = (bytes) => bytes?.length > 4 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;

/** The bytes of it, or null when there is none. */
export async function lastSight(archiveDir, graph, light) {
  const bytes = await fs.readFile(fileOf(archiveDir, graph, light)).catch(() => null);
  return isJpeg(bytes) ? bytes : null;
}
export async function keepSight(archiveDir, graph, light, bytes) {
  const file = fileOf(archiveDir, graph, light);
  if (!isJpeg(bytes)) throw httpError(415, 'It is not a JPEG picture.');
  await ensureDir(path.dirname(file));
  await atomicWriteFile(file, bytes);
}
