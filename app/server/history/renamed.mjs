// Which name a note had when. Its earlier days and copies are kept under the name of that time, so every name that
// Alexandria gives a note, or a folder of notes, is written down once: `history/renamed/<computer>.jsonl`, a line
// `{ at, from, to }` for each, with paths in the archive. Nothing can make these lines again, so they are no cache. Each
// computer writes its own file and no other, or a sync program would find two versions of it. All of them are read.
// What comes back from the trash, or from a day, is written down here too: `{ at, from, to, away }`, or `day` for `away`. A
// day on which the note was not there does not say whether the one of that name after it is the same. What follows from the
// lines for one note is in `lives.mjs`.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

import { atomicWriteFile, ensureDir } from '../fs-atomic.mjs';
import { withArchiveLock } from '../memory/lock.mjs';

const dirOf = (archiveDir) => path.join(path.resolve(archiveDir), 'history', 'renamed');
const foldCase = process.platform === 'win32' || process.platform === 'darwin';
const plain = (p) => String(p || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '').normalize('NFC');
export const keyOf = (name) => (foldCase ? name.toLowerCase() : name);
export const same = (a, b) => a === b || keyOf(a) === keyOf(b);

/** What follows `top` in this path, `''` when it is `top` itself, and null when it is not in it. */
export function under(relPath, top) {
  const segs = relPath.split('/'), tops = top.split('/');
  if (segs.length < tops.length || !tops.every((t, i) => same(t, segs[i]))) return null;
  return segs.slice(tops.length).map((s) => `/${s}`).join('');
}

export const isNote = (p) => Boolean(under(p, 'memory/notes')) && !p.split('/').some((s) => s === '..' || s === '.');

/**
 * A note or a folder of notes has another name since now, or is there again. from, to: paths in the archive. again: `{ away }`,
 * when it was thrown away, or `{ day }`, the time of the day that it comes from, and `as`, the name it had on that day.
 */
export async function wasRenamed(archiveDir, computer, from, to, again = {}) {
  return wereRenamed(archiveDir, computer, [[from, to]], again);
}

export async function wereRenamed(archiveDir, computer, moves, again = {}) {
  const file = path.join(dirOf(archiveDir), `${computer}.jsonl`);
  await ensureDir(path.dirname(file));
  const at = new Date().toISOString();
  const line = moves.map(([from, to]) => JSON.stringify({ at, from: plain(from), to: plain(to), ...again })).join('\n');
  await withArchiveLock(archiveDir, 'renamed', async () => {
    const raw = await textOf(file);
    await atomicWriteFile(file, `${raw}${raw && !raw.endsWith('\n') ? '\n' : ''}${line}\n`, 'utf8');
  });
}
const textOf = (file) => fs.readFile(file, 'utf8').catch((err) => { if (err.code === 'ENOENT') return ''; throw err; });

const filesIn = async (dir) => (await fs.readdir(dir).catch(() => [])).filter((n) => n.endsWith('.jsonl') && !n.startsWith('.'));

/** What a line says, `{ at, from, to, print }`, with `since` when it tells of one that is there again, or null when it has not arrived whole or is not about notes. */
function told(line) {
  let r = null;
  try { r = JSON.parse(line); } catch {}
  if (typeof r?.at !== 'string' || typeof r.from !== 'string' || typeof r.to !== 'string') return null;
  const from = plain(r.from), to = plain(r.to);
  if (!isNote(from) || !isNote(to)) return null;
  const [since] = [r.away, r.day].filter((t) => typeof t === 'string');
  return { at: r.at, from, to, ...(since === undefined ? {} : { since, thrown: since === r.away }), ...(typeof r.as === 'string' ? { as: plain(r.as) } : {}), print: crypto.createHash('sha256').update([r.at, from, to].join('\0')).digest('hex') };
}

/** Every line of every computer, the oldest first. One that is told twice, as in a sync program's copy of a file, is one. */
export async function readLines(archiveDir) {
  const dir = dirOf(archiveDir), all = new Map();
  for (const name of await filesIn(dir)) {
    for (const line of (await fs.readFile(path.join(dir, name), 'utf8').catch(() => '')).split('\n')) {
      const r = told(line);
      if (r) all.set(r.print, { ...r, by: name.split('.')[0] });
    }
  }
  return [...all.values()].sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
}

/** When a note that had this name last got another one, or null when none did, or another got the name after that. */
export async function leftSince(archiveDir, relPath) {
  const last = (await readLines(archiveDir)).findLast((r) => r.since === undefined && (under(relPath, r.from) !== null || under(relPath, r.to) !== null));
  return last && under(relPath, last.from) !== null ? last.at : null;
}

/** What was forgotten is not named here either. Each computer takes it out of what it wrote itself. prints: a Set. */
export async function forgetRenames(archiveDir, computer, prints) {
  const dir = dirOf(archiveDir), own = (await filesIn(dir)).filter((n) => n.startsWith(`${computer}.`));
  if (!own.length || !prints.size) return;
  await withArchiveLock(archiveDir, 'renamed', async () => {
    for (const file of own.map((n) => path.join(dir, n))) {
      const lines = (await textOf(file)).split('\n').filter(Boolean), left = lines.filter((l) => !prints.has(told(l)?.print));
      if (left.length === lines.length) continue;
      if (left.length) await atomicWriteFile(file, `${left.join('\n')}\n`, 'utf8');
      else await fs.unlink(file).catch(() => {});
    }
  });
}
