// What you took out of a file of lines (a mark in a book, what an agent remembers, a note it proposed), so that a sync
// does not bring it back. When two computers changed such a file, the lines of both are kept: one that is gone here and
// still stands in the other copy looks like a new one. The archive's trash knows better, and it is synced as well.
//
// A line only stays away when it is, letter for letter, the one that was taken out, and stands in one of the two copies.
// Changed since, or brought back since, it is kept: rather a line too many than one too few. What is brought back is
// noted beside the removals, so that the line itself can come back as it was.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import { atomicWriteFile, safeResolve, slugify } from '../fs-atomic.mjs';
import { linePrint } from './merge.mjs';

const BROUGHT_BACK = /^(\d{8}T\d{9}Z)-[a-f0-9]+-brought-back\.json$/;
const stampOf = (iso) => String(iso || '').replace(/[-:.]/g, '');
const names = (dir) => fs.readdir(dir).catch(() => []);

/** The start and end of the names under which the marks taken out of one book stand in the trash, after the time. */
export const removedMarkName = (workId, id = null) => ({
  start: `notes__${slugify(workId, 'work').slice(0, 40)}__`,
  end: `${id === null ? '' : slugify(id, 'note').slice(0, 32)}__removed.jsonl`,
});

/** The words you looked up, and the name under which one that you took out stands in the trash. */
export const WORDS = 'memory/yours/words.jsonl';
export function removedWordName(archiveDir, id) {
  const name = `${stampOf(new Date().toISOString())}-${crypto.randomBytes(4).toString('hex')}-words__${slugify(id, 'word').slice(0, 32)}__removed.jsonl`;
  return { name, path: safeResolve(archiveDir, '.trash', name) };
}

/**
 * Say it before lines are put back: what was taken out until now may stand there again. With `line` this is said of that
 * line only (Undo), else of all (an earlier day, a backup). Gives the file that says it, for when nothing came of it.
 */
export async function bringingBack(archiveDir, line = null) {
  const now = new Date().toISOString();
  const file = safeResolve(archiveDir, '.trash', `${stampOf(now)}-${crypto.randomBytes(4).toString('hex')}-brought-back.json`);
  await atomicWriteFile(file, `${JSON.stringify({ at: now, ...(line ? { line: linePrint(line) } : {}) })}\n`, 'utf8');
  return file;
}

/** What stays of a removed mark whose words you had forgotten: its print, by which a sync still knows it. */
const isForgotten = (line) => typeof line?.was === 'string' && line.id === undefined;
const MARKS_FILE = /^notes\/([^/]+)\.jsonl$/i;

/**
 * The names in `.trash/` of the marks that you took out of this book, and of their earlier wordings, for when its earlier days
 * are forgotten. One that is in the book is not among them, nor one that may be of another book: the names there are cut short.
 * For each removal its print is written beside it, or a sync would bring the mark back from another computer.
 */
export async function forgettableMarks(archiveDir, relPath, { write = true } = {}) {
  const work = MARKS_FILE.exec(relPath)?.[1];
  if (!work) return [];
  const { start } = removedMarkName(work), trash = safeResolve(archiveDir, '.trash');
  const now = await fs.readFile(safeResolve(archiveDir, ...relPath.split('/')), 'utf8').catch((err) => { if (err.code === 'ENOENT') return ''; throw err; });
  const here = new Set(), torn = [];
  for (const line of now.replace(/^\uFEFF/, '').split('\n')) {
    try { const m = JSON.parse(line); for (const id of [m.id, ...(Array.isArray(m.uids) ? m.uids : [])]) here.add(id); } catch { torn.push(line); }
  }
  const out = [];
  for (const name of await names(trash)) {
    const [, stamp, copy, rest] = /^(\d{8}T\d{9}Z)-(copy)?[a-f0-9]+-(.+)$/.exec(name) || [];
    if (!stamp || !rest.startsWith(start) || !rest.endsWith('.jsonl')) continue;
    const mark = await fs.readFile(safeResolve(trash, name), 'utf8').then(JSON.parse).catch(() => null); // one line, or it is no mark by itself
    if (typeof mark?.id !== 'string') continue;
    if (mark.workId === undefined ? start !== `notes__${work}__` : mark.workId !== work) continue;
    const ids = [mark.id, ...(Array.isArray(mark.uids) ? mark.uids : [])];
    if (ids.some((id) => here.has(id) || torn.some((line) => line.includes(id)))) continue;
    if (write && !copy && rest.endsWith('__removed.jsonl')) {
      const was = linePrint(mark);
      await atomicWriteFile(safeResolve(trash, `${stamp}-${was.slice(0, 8)}-${start}forgotten__removed.jsonl`), `${JSON.stringify({ was })}\n`, 'utf8');
    }
    out.push(name);
  }
  return out;
}

/** Whether `.trash/` still holds any removed marks for this book that can be forgotten. Read-only. */
export async function hasForgettableMarks(archiveDir, relPath) {
  return (await forgettableMarks(archiveDir, relPath, { write: false })).length > 0;
}

/** The prints of the lines you took out of this file and did not bring back since. */
export async function removedFrom(archiveDir, relPath) {
  const parts = String(relPath).split('/');
  const trash = safeResolve(archiveDir, '.trash');
  const trashed = await names(trash);
  const back = new Map(); // print of a line, or null for all of them -> when it was last brought back
  for (const name of trashed) {
    const stamp = BROUGHT_BACK.exec(name)?.[1];
    if (!stamp) continue;
    const said = await fs.readFile(safeResolve(trash, name), 'utf8').then(JSON.parse).catch(() => null);
    const line = typeof said?.line === 'string' ? said.line : null;
    if (stamp > (back.get(line) || '')) back.set(line, stamp);
  }
  const prints = new Set();
  const add = (print, stamp) => {
    if (stamp > (back.get(null) || '') && stamp > (back.get(print) || '')) prints.add(print);
  };

  if ((parts.length === 2 && parts[0] === 'notes') || relPath === WORDS) {
    const { start, end } = relPath === WORDS ? { start: 'words__', end: '__removed.jsonl' } : removedMarkName(parts[1].replace(/\.jsonl$/i, ''));
    for (const name of trashed) {
      const [, stamp, rest] = /^(\d{8}T\d{9}Z)-[a-f0-9]+-(.+)$/.exec(name) || [];
      if (!stamp || !rest.startsWith(start) || !rest.endsWith(end)) continue;
      const line = await fs.readFile(safeResolve(trash, name), 'utf8').then(JSON.parse).catch(() => null);
      if (line) add(isForgotten(line) ? line.was : linePrint(line), stamp);
    }
    return prints;
  }

  const agent = parts[0] === 'memory' && parts[1] === 'agents' ? parts[2] : null;
  if (!agent && relPath !== 'proposals/notes.jsonl') return prints;
  const dir = safeResolve(archiveDir, 'trash', agent ? 'agent-memory' : 'proposals');
  for (const name of await names(dir)) {
    if (!name.endsWith('.json') || (agent && !name.includes(`-${agent}-`))) continue;
    const it = await fs.readFile(safeResolve(dir, name), 'utf8').then(JSON.parse).catch(() => null);
    if (typeof it?.was === 'string') add(it.was, stampOf(it.deletedAt));
  }
  return prints;
}
