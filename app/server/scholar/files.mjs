// The file that came with a source: a paper out of Zotero is read like any other book, and it is one source with the
// same file in your Library.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { safeResolve } from '../fs-atomic.mjs';
import { importBuffer } from '../import/index.mjs';
import { findDuplicateWork, updateWorkMeta } from '../import/works.mjs';
import { extractYear, foldText, formatNamePlain, httpError } from './util.mjs';
import { getSource, listSources, readableFiles, updateSource } from './sources.mjs';

const reading = new Map(); // one at a time for each source: pressed twice it is still one book

/** Puts the file of a source among your books, called as the source is: `{ source, work, created }`. One that is there already stays as it is. */
export function readFileOf(archiveDir, id) {
  const key = `${path.resolve(archiveDir)}\n${id}`, under = reading.get(key);
  if (under) return under;
  const now = bring(archiveDir, id).finally(() => reading.delete(key));
  reading.set(key, now);
  return now;
}

async function bring(archiveDir, id) {
  const source = await getSource(archiveDir, id);
  if (!source) throw httpError(404, `Source "${id}" not found.`);
  const has = source['x-alexandria']?.workId, there = has && await fs.stat(safeResolve(archiveDir, 'books', has, 'meta.json')).catch(() => null);
  if (there) return { source, work: { id: has }, created: false };
  const files = readableFiles(source);
  if (!files.length) throw httpError(404, 'No file that can be read came with this source.');
  let last = null;
  for (const file of files) {
    let buffer;
    try { buffer = await fs.readFile(safeResolve(archiveDir, 'scholar', 'files', source.id, file.filename)); } catch { last ||= httpError(404, 'The file is not in the archive any more.'); continue; }
    let work = (await findDuplicateWork(archiveDir, { sourceHash: crypto.createHash('sha256').update(buffer).digest('hex') }))?.match, created = false;
    if (!work) {
      try { ({ work } = await importBuffer(archiveDir, buffer, file.filename, { within: pagesOf(source) })); } catch (err) { last = err; continue; }
      if (!work?.id) { last = httpError(400, 'It is no text that can be read as a book.'); continue; } // a list of highlights, say
      created = true;
      ({ work } = await updateWorkMeta(archiveDir, work.id, namesFrom(source), { userEdit: false }));
    }
    // A volume you have cited stays what its quotations are cited by, and a chapter that brought its file is only read there.
    const theirs = !created && ((await listSources(archiveDir, { workId: work.id })).some((s) => s.id !== source.id) || (source.type === 'chapter' && foldText(source.title || '').trim() !== foldText(work.title || '').trim()));
    return { source: theirs ? source : await updateSource(archiveDir, source.id, { workId: work.id }), work, created };
  }
  throw last;
}

/** Where the paper stands in its journal: `{ from, to }`, or null when that is not said in plain numbers. */
function pagesOf(source) {
  const [, from, to = from] = /^\s*(?:pp?\.\s*)?(\d+)(?:\s*[-–—]+\s*(\d+))?\s*$/.exec(source.page || '') || [];
  if (!from) return null;
  const last = to.length < from.length ? from.slice(0, from.length - to.length) + to : to; // 304-45
  return { from: Number(from), to: Number(last) };
}

/** What the source says of itself counts for more than what a PDF says. */
function namesFrom(source) {
  const people = (source.author?.length ? source.author : source.editor || []), names = people.map(formatNamePlain).filter(Boolean), year = extractYear(source.issued);
  const first = people[0];
  return {
    ...(source.title ? { title: source.title.replace(/<\/?(?:i|b|em|strong|sub|sup|sc|span)\b[^>]*>/gi, '').replace(/&amp;/g, '&') } : {}),
    ...(names.length ? { author: names.join(', ') } : {}),
    ...(first?.family && first.given ? { authorSort: `${first.family}, ${first.given}` } : {}),
    ...(Number.isInteger(year) ? { year } : {}),
  };
}
