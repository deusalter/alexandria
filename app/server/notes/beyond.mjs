// Chapters and days link to notes too: a note you rename or move takes those links with it, as the links in notes are.
import fsp from 'node:fs/promises';
import path from 'node:path';
import { atomicWriteFile, atomicWriteJson, bytesNow, contentRevision, holdsNow, isThere, readJsonIfExists, safeResolve, untilKept } from '../fs-atomic.mjs';
import { cacheChapterStat, chapterFilesOf, hashBytes, isManuscriptId, isSameFileName, manuscriptMetaPath, withManuscriptLock } from '../manuscripts/paths.mjs';
import { createVersionSnapshot } from '../manuscripts/versions.mjs';
import { archiveQueueKey, enqueueWrite } from '../writes.mjs';
import { keepWhatGoes } from '../written-over.mjs';
import { wordsIn } from '../../ui/studio/count.js';

const at = (archiveDir, rel) => safeResolve(archiveDir, ...rel.split('/'));
const decodeUtf8 = (buf) => {
  if (!buf) return null;
  const text = buf.toString('utf8');
  return Buffer.from(text, 'utf8').equals(buf) ? text : null;   // what is not plain UTF-8 is left as it is
};
const read = (file) => decodeUtf8(bytesNow(file));
const named = (dir) => fsp.readdir(dir, { withFileTypes: true }).catch(() => []);

// What a chapter shows out of its own folder, such as pictures/lamp.png, is no link to a note.
const ownOf = (file) => (target) => { try { return isThere(path.join(path.dirname(file), ...decodeURIComponent(target).split('/'))); } catch { return false; } };
const isOwn = (archiveDir, rel) => (rel.startsWith('manuscripts/') ? ownOf(at(archiveDir, rel)) : () => false);

// rewrite(text, isOwn) -> { content, changes }. What the chapters and days with such links will say: [{ path, was, text }], paths from
// the top of the archive, was: the print of what is in them now. Nothing is written.
export async function pagesBeyond(archiveDir, rewrite) {
  const files = [], out = [];
  for (const d of await named(at(archiveDir, 'manuscripts'))) {
    if (!d.isDirectory() || !isManuscriptId(d.name)) continue;
    const meta = await readJsonIfExists(manuscriptMetaPath(archiveDir, d.name), null).catch(() => null);
    if (meta) for (const c of await chapterFilesOf(archiveDir, d.name, meta).catch(() => [])) if (c.file) files.push(`manuscripts/${d.name}/${c.file}`);
  }
  for (const d of await named(at(archiveDir, 'memory/yours'))) if (d.isFile() && /\.md$/i.test(d.name)) files.push(`memory/yours/${d.name}`);
  let next = 0;
  const results = new Array(files.length);
  const worker = async () => {
    while (next < files.length) {
      const i = next++;
      const file = files[i];
      const text = await fsp.readFile(at(archiveDir, file)).then((buf) => (buf.includes('[') ? decodeUtf8(buf) : null), () => null);
      const page = text && rewrite(text, isOwn(archiveDir, file));
      if (page?.changes) results[i] = { path: file, was: contentRevision(text), before: text, text: page.content };
    }
  };
  await Promise.all(Array.from({ length: Math.min(16, files.length) }, worker));
  for (const r of results) if (r) out.push(r);
  return out;
}

// Writes them. A page that says something else by now has its links changed in what it says, or without rewrite is left alone.
// A draft is kept as a version before, and a day's words among its earlier ones. Returns { updated: [{ path, count }], skipped: [{ path, reason }] }.
export async function relinkBeyond(archiveDir, pages, rewrite = null) {
  const updated = [], skipped = [], drafts = Map.groupBy(pages, (p) => (p.path.startsWith('manuscripts/') ? p.path.split('/')[1] : null));
  // write(file, was, now) puts it there, only over what was read.
  const change = (page, write) => untilKept(async () => {
    const file = at(archiveDir, page.path), was = read(file);
    if (was === null) return;
    const anew = rewrite?.(was, isOwn(archiveDir, page.path)), now = contentRevision(was) === page.was ? { content: page.text, changes: anew?.changes ?? 1 } : anew;
    if (!now?.changes) return;
    await write(file, was, now.content, () => atomicWriteFile(file, now.content, 'utf8', { lastLook: () => holdsNow(file, was) }));
    updated.push({ path: page.path, count: now.changes });
  }).catch((err) => { if (err?.statusCode !== 503) throw err; skipped.push({ path: page.path, reason: 'busy' }); });

  for (const [id, own] of drafts) {
    if (!id) {
      await enqueueWrite(archiveQueueKey(archiveDir, 'memory::yours'), async () => { for (const page of own) await change(page, (file, was, now, put) => keepWhatGoes(archiveDir, file, was, now, put)); });
      continue;
    }
    await withManuscriptLock(archiveDir, id, async () => {
      const metaPath = manuscriptMetaPath(archiveDir, id), meta = await readJsonIfExists(metaPath, null);
      if (!meta) return;
      await createVersionSnapshot(archiveDir, id, { meta, auto: true, once: true });
      const chapters = Array.isArray(meta.chapters) ? meta.chapters : [];
      let changed = false;
      for (const page of own) await change(page, async (file, was, now, put) => {
        await put();
        const rev = hashBytes(Buffer.from(now, 'utf8')), words = wordsIn(now), chapter = chapters.find((c) => typeof c?.file === 'string' && isSameFileName(c.file, path.basename(file)));
        await cacheChapterStat(file, rev, words);
        if (chapter) { Object.assign(chapter, { rev, words }); changed = true; }
      });
      if (changed) await atomicWriteJson(metaPath, { ...meta, words: chapters.reduce((sum, c) => sum + (Number(c?.words) || 0), 0) });
    });
  }
  return { updated, skipped };
}
