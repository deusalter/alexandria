// Which name a note had when. Its earlier days and copies are kept under the name of that time, so every name that
// Alexandria gives a note, or a folder of notes, is written down once: `history/renamed/<computer>.jsonl`, a line
// `{ at, from, to }` for each, with paths in the archive. Nothing can make these lines again, so they are no cache. Each
// computer writes its own file, and all of them are read.
import fs from 'node:fs/promises';
import path from 'node:path';

import { atomicWriteFile, ensureDir } from '../fs-atomic.mjs';

const dirOf = (archiveDir) => path.join(path.resolve(archiveDir), 'history', 'renamed');
const foldCase = process.platform === 'win32' || process.platform === 'darwin';
const plain = (p) => String(p || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '').normalize('NFC');
const same = (a, b) => a === b || (foldCase && a.toLowerCase() === b.toLowerCase());

/** What follows `top` in this path, `''` when it is `top` itself, and null when it is not in it. */
function under(relPath, top) {
  const segs = relPath.split('/'), tops = top.split('/');
  if (segs.length < tops.length || !tops.every((t, i) => same(t, segs[i]))) return null;
  return segs.slice(tops.length).map((s) => `/${s}`).join('');
}

const isNote = (p) => Boolean(under(p, 'memory/notes')) && !p.split('/').some((s) => s === '..' || s === '.');

/** A note or a folder of notes has another name since now. from, to: paths in the archive. */
export async function wasRenamed(archiveDir, computer, from, to, at = new Date()) {
  const file = path.join(dirOf(archiveDir), `${computer}.jsonl`);
  await ensureDir(path.dirname(file));
  const raw = await fs.readFile(file, 'utf8').catch((err) => { if (err.code === 'ENOENT') return ''; throw err; });
  const line = JSON.stringify({ at: at.toISOString(), from: plain(from), to: plain(to) });
  await atomicWriteFile(file, `${raw}${raw && !raw.endsWith('\n') ? '\n' : ''}${line}\n`, 'utf8');
}

/** Every line of every computer, the oldest first: `{ at, from, to, file, line }`. */
async function readRenames(archiveDir) {
  const dir = dirOf(archiveDir), out = [];
  const names = (await fs.readdir(dir).catch(() => [])).filter((n) => n.endsWith('.jsonl') && !n.startsWith('.'));
  for (const name of names) {
    const file = path.join(dir, name);
    for (const line of (await fs.readFile(file, 'utf8').catch(() => '')).split('\n')) {
      let r = null;
      try { r = JSON.parse(line); } catch {} // one that has not arrived whole
      if (typeof r?.at !== 'string' || typeof r.from !== 'string' || typeof r.to !== 'string') continue;
      const from = plain(r.from), to = plain(r.to);
      if (isNote(from) && isNote(to)) out.push({ at: r.at, from, to, file, line });
    }
  }
  return out.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
}

/** The name it has after all that came after the first `n` renames. */
const nameSince = (renames, relPath, n) => renames.slice(n).reduce((name, r) => {
  const rest = under(name, r.from);
  return rest === null ? name : r.to + rest;
}, relPath);

/**
 * The names of a note, the newest first: `[{ name, since }]`, or null when it always had this one. A note that got a name
 * which another had before does not have the days of that one, as long as that one is there. `lines` are those that name it.
 * isThere: whether a file of this name is in the archive now.
 */
export async function namesOfNote(archiveDir, relPath, isThere) {
  if (!isNote(relPath)) return null;
  const renames = await readRenames(archiveDir);
  const names = [], lines = [];
  let name = relPath;
  for (let i = renames.length - 1; i >= 0 && name !== null; i -= 1) {
    const r = renames[i], before = under(name, r.to), went = before === null ? under(name, r.from) : null;
    if (before !== null) {
      names.push({ name, since: r.at });
      if (!before) lines.push(r);
      name = r.from + before;
    } else if (went !== null && (await isThere(nameSince(renames, r.to + went, i + 1)))) {
      names.push({ name, since: r.at });
      name = null;
    }
  }
  if (!names.length) return null;
  if (name !== null) names.push({ name, since: '' });
  return Object.assign(names, { lines });
}

/** The name it had at this time, or null when it was another note's. */
export const nameThen = (names, at) => names.find((n) => String(at) > n.since)?.name ?? null;

/** Where the note went that had this name last: `{ relPath, since }`, or null. */
export async function wentElsewhere(archiveDir, relPath) {
  if (!isNote(relPath)) return null;
  const renames = await readRenames(archiveDir);
  for (let i = renames.length - 1; i >= 0; i -= 1) {
    const rest = under(relPath, renames[i].from);
    if (rest !== null) return { relPath: nameSince(renames, renames[i].to + rest, i + 1), since: renames[i].at };
    if (under(relPath, renames[i].to) !== null) return null;
  }
  return null;
}

/** What was forgotten is not named here either. */
export async function forgetRenames(archiveDir, lines) {
  for (const file of new Set(lines.map((l) => l.file))) {
    const gone = new Set(lines.filter((l) => l.file === file).map((l) => l.line));
    const left = (await fs.readFile(file, 'utf8')).split('\n').filter((l) => l && !gone.has(l));
    if (left.length) await atomicWriteFile(file, `${left.join('\n')}\n`, 'utf8');
    else await fs.unlink(file).catch(() => {});
  }
}
