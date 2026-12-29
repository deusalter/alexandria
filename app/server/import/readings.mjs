// Books brought in before the app kept readings (the small letters over words: furigana, pinyin, zhuyin) lost them.
// They are still in the source file kept beside the book. The first time a chapter of such a book is opened they are
// taken from there and set over the same words. The text, the ids and everything marked stay exactly as they are.
import fs from 'node:fs/promises';
import path from 'node:path';
import { atomicWriteJson, readJsonIfExists, safeResolve } from '../fs-atomic.mjs';

const SOURCES = {
  epub: [/^source\.epub$/i, () => import('./epub.mjs').then((m) => m.importEpubBuffer)],
  html: [/^source\.(?:x?html|htm)$/i, () => import('./html.mjs').then((m) => m.importHtmlBuffer)],
};
const looked = new Map(); // book folder -> the promise of having looked

const hasReadings = (html) => /<(?:\w+:)?rt[\s>]/i.test(html);
async function inSource(format, buffer) {
  if (format === 'html') return hasReadings(buffer.toString('utf8'));
  const { default: AdmZip } = await import('adm-zip');
  return new AdmZip(buffer).getEntries().some((e) => /\.(?:x?html?|xml)$/i.test(e.entryName) && hasReadings(e.getData().toString('utf8')));
}

/** Which books were looked at is a cache: deleted, they are looked at once more. */
const seenPath = (archiveDir) => safeResolve(archiveDir, '.alexandria', 'readings.json');
let writing = Promise.resolve();
function remember(archiveDir, key) {
  writing = writing.then(async () => {
    const seen = (await readJsonIfExists(seenPath(archiveDir), null).catch(() => null)) || {};
    await atomicWriteJson(seenPath(archiveDir), { ...seen, [key]: 1 });
  }).catch(() => {});
  return writing;
}

async function look(archiveDir, workId) {
  const bookDir = safeResolve(archiveDir, 'books', workId);
  const meta = await readJsonIfExists(safeResolve(bookDir, 'meta.json'), null);
  const source = SOURCES[String(meta?.sourceFormat || '').toLowerCase()];
  if (!source) return false;
  const key = `${workId} ${meta.sourceHash || ''}`;
  const seen = await readJsonIfExists(seenPath(archiveDir), null).catch(() => null);
  if (seen?.[key]) return false;

  const kept = (await fs.readdir(bookDir)).find((n) => source[0].test(n));
  const buffer = kept ? await fs.readFile(path.join(bookDir, kept)) : null;
  let changed = false;
  if (buffer && (await inSource(meta.sourceFormat.toLowerCase(), buffer))) {
    const parseSource = await source[1]();
    const { builtTexts } = await parseSource(archiveDir, buffer, meta.sourceFilename || kept, { builtOnly: true });
    // The same words in the same order: the first time they stand in the book takes the first reading, and so on.
    const known = new Map();
    const offer = (text, ruby) => known.set(text, [...(known.get(text) || []), ruby || null]);
    for (const { data } of builtTexts) {
      for (const b of data.blocks) offer(b.text, b.ruby);
      for (const f of data.footnotes || []) offer(JSON.stringify(f.paragraphs), f.ruby);
    }
    const textDir = safeResolve(bookDir, 'text');
    for (const name of (await fs.readdir(textDir)).filter((n) => n.endsWith('.json')).sort()) {
      const file = path.join(textDir, name);
      const data = await readJsonIfExists(file, null);
      if (!Array.isArray(data?.blocks)) continue;
      let mine = false;
      const take = (it, text) => {
        const ruby = known.get(text)?.shift();
        if (ruby && !it.ruby) { it.ruby = ruby; mine = true; }
      };
      for (const b of data.blocks) take(b, b.text);
      for (const f of data.footnotes || []) take(f, JSON.stringify(f.paragraphs));
      if (mine) { await atomicWriteJson(file, data); changed = true; }
    }
  }
  await remember(archiveDir, key);
  return changed;
}

/** Sees to it that a book has the readings of its source. True when some were set just now. Never fails a reading. */
export function readingsFor(archiveDir, workId) {
  const at = path.resolve(archiveDir) + '\n' + workId;
  if (!looked.has(at)) looked.set(at, look(archiveDir, workId).catch(() => false));
  return looked.get(at);
}
