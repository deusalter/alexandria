// Which name a note had when. Its earlier days and copies are kept under the name of that time, so every name that
// Alexandria gives a note, or a folder of notes, is written down once: `history/renamed/<computer>.jsonl`, a line
// `{ at, from, to }` for each, with paths in the archive. Nothing can make these lines again, so they are no cache. Each
// computer writes its own file and no other, or a sync program would find two versions of it. All of them are read.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

import { atomicWriteFile, ensureDir } from '../fs-atomic.mjs';
import { withArchiveLock } from '../memory/lock.mjs';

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
  const line = JSON.stringify({ at: at.toISOString(), from: plain(from), to: plain(to) });
  await withArchiveLock(archiveDir, 'renamed', async () => {
    const raw = await textOf(file);
    await atomicWriteFile(file, `${raw}${raw && !raw.endsWith('\n') ? '\n' : ''}${line}\n`, 'utf8');
  });
}
const textOf = (file) => fs.readFile(file, 'utf8').catch((err) => { if (err.code === 'ENOENT') return ''; throw err; });

const filesIn = async (dir) => (await fs.readdir(dir).catch(() => [])).filter((n) => n.endsWith('.jsonl') && !n.startsWith('.'));

/** What a line says, `{ at, from, to, print }`, or null when it has not arrived whole or is not about notes. */
function told(line) {
  let r = null;
  try { r = JSON.parse(line); } catch {}
  if (typeof r?.at !== 'string' || typeof r.from !== 'string' || typeof r.to !== 'string') return null;
  const from = plain(r.from), to = plain(r.to);
  if (!isNote(from) || !isNote(to)) return null;
  return { at: r.at, from, to, print: crypto.createHash('sha256').update([r.at, from, to].join('\0')).digest('hex') };
}

/** Every rename of every computer, the oldest first. One that is told twice, as in a sync program's copy of a file, is one. */
async function readRenames(archiveDir) {
  const dir = dirOf(archiveDir), all = new Map();
  for (const name of await filesIn(dir)) {
    for (const line of (await fs.readFile(path.join(dir, name), 'utf8').catch(() => '')).split('\n')) {
      const r = told(line);
      if (r) all.set(r.print, { ...r, by: name.split('.')[0] });
    }
  }
  return [...all.values()].sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
}

/** The name it has after all that came after the first `n` renames. */
const nameSince = (renames, relPath, n) => renames.slice(n).reduce((name, r) => {
  const rest = under(name, r.from);
  return rest === null ? name : r.to + rest;
}, relPath);

/**
 * The names of a note, the newest first: `[{ name, since, by, line }]`, or null when it always had this one. A note that got a
 * name which another had before does not have the days of that one. `by` is the computer that gave it, `line` the print of the
 * line that says so, if it names this note, and a name is `shared` when it is known that another note had it too. stands(relPath, since): whether that other one still goes by the name it got then,
 * among the notes or in the trash. One that is nowhere is this one: a day came back on which it had the old name.
 */
export async function namesOfNote(archiveDir, relPath, stands) {
  if (!isNote(relPath)) return null;
  const renames = await readRenames(archiveDir);
  const names = [], own = new Set();
  let name = relPath;
  for (let i = renames.length - 1; i >= 0 && name !== null; i -= 1) {
    const r = renames[i], before = under(name, r.to), went = before === null ? under(name, r.from) : null;
    if (before !== null) {
      names.push({ name, since: r.at, by: r.by, line: before ? null : r.print });
      own.add(r);
      name = r.from + before;
    } else if (went !== null && (await stands(nameSince(renames, r.to + went, i + 1), r.at))) {
      names.push({ name, since: r.at });
      name = null;
    }
  }
  if (!names.length) return null;
  if (name !== null) names.push({ name, since: '' });
  for (const n of names) n.shared = renames.some((r) => !own.has(r) && (under(n.name, r.from) !== null || under(n.name, r.to) !== null));
  return names;
}

/** The name it had at this time, or null when it was another note's. */
export const nameThen = (names, at) => names.find((n) => String(at) > n.since)?.name ?? null;

/** Where the notes went that had this name, the last of them first: `[{ relPath, since }]`. */
export async function wentElsewhere(archiveDir, relPath) {
  if (!isNote(relPath)) return [];
  const renames = await readRenames(archiveDir), out = [];
  for (let i = renames.length - 1; i >= 0; i -= 1) {
    const r = renames[i], rest = under(relPath, r.from);
    if (rest !== null) out.push({ relPath: nameSince(renames, r.to + rest, i + 1), since: r.at });
    else if (under(relPath, r.to) !== null) break; // from then on another one had it
  }
  return out;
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
