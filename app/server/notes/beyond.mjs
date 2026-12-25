// Chapters and days link to notes too: a note you rename or move takes those links with it, as the links in notes are.
import fsp from 'node:fs/promises';
import path from 'node:path';
import { atomicWriteFile, atomicWriteJson, contentRevision, readJsonIfExists, safeResolve, wordCount } from '../fs-atomic.mjs';
import { withManuscriptLock } from '../manuscripts/paths.mjs';

const names = async (dir) => (await fsp.readdir(dir, { withFileTypes: true }).catch(() => []));
const read = async (file) => {
  const buf = await fsp.readFile(file).catch(() => null), text = buf && buf.toString('utf8');
  return buf && Buffer.from(text, 'utf8').equals(buf) ? text : null;   // what is not plain UTF-8 is left as it is
};

// rewrite(text) -> { content, changes }. Returns [{ path, count }], paths from the top of the archive.
export async function relinkBeyondNotes(archiveDir, rewrite) {
  const out = [];
  for (const d of await names(safeResolve(archiveDir, 'manuscripts'))) {
    if (!d.isDirectory() || !/^ms-[a-z0-9-]+$/i.test(d.name)) continue;
    await withManuscriptLock(archiveDir, d.name, async () => {
      const dir = safeResolve(archiveDir, 'manuscripts', d.name), metaPath = safeResolve(dir, 'manuscript.json'), meta = await readJsonIfExists(metaPath, null).catch(() => null);
      let changed = false;
      for (const chapter of Array.isArray(meta?.chapters) ? meta.chapters : []) {
        if (!chapter || typeof chapter.file !== 'string' || path.basename(chapter.file) !== chapter.file) continue;
        const file = safeResolve(dir, chapter.file), text = await read(file);
        if (text === null) continue;
        const { content, changes } = rewrite(text);
        if (!changes) continue;
        await atomicWriteFile(file, content, 'utf8');
        if (chapter.rev) chapter.rev = contentRevision(content);
        chapter.words = wordCount(content);
        changed = true;
        out.push({ path: `manuscripts/${d.name}/${chapter.file}`, count: changes });
      }
      if (changed) await atomicWriteJson(metaPath, { ...meta, words: meta.chapters.reduce((sum, c) => sum + (Number(c?.words) || 0), 0) });
    });
  }
  const days = safeResolve(archiveDir, 'memory', 'yours');
  for (const d of await names(days)) {
    if (!d.isFile() || !d.name.endsWith('.md')) continue;
    const file = safeResolve(days, d.name), text = await read(file);
    if (text === null) continue;
    const { content, changes } = rewrite(text);
    if (!changes) continue;
    await atomicWriteFile(file, content, 'utf8');
    out.push({ path: `memory/yours/${d.name}`, count: changes });
  }
  return out;
}
