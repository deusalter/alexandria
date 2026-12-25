// Which name a note had when. Its earlier days and copies are kept under the name of that time, so every other name that a
// note or a folder of notes gets, here or in another program, is written down once: `history/renamed/<computer>.jsonl`, a line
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

/** Notes or folders of notes have another name since now: `[{ from, to }]`, paths in the archive. */
export async function wereRenamed(archiveDir, computer, moves, at = new Date()) {
  const file = path.join(dirOf(archiveDir), `${computer}.jsonl`);
  await ensureDir(path.dirname(file));
  const raw = await fs.readFile(file, 'utf8').catch((err) => { if (err.code === 'ENOENT') return ''; throw err; });
  const lines = moves.map(({ from, to }) => `${JSON.stringify({ at: at.toISOString(), from: plain(from), to: plain(to) })}\n`).join('');
  await atomicWriteFile(file, `${raw}${raw && !raw.endsWith('\n') ? '\n' : ''}${lines}`, 'utf8');
}

/**
 * Notes to which another program gave another name: one went and one came in the same look, with the very time and size it
 * had. Of several that are alike, the one that is called the same is meant. before: `Map(path in the notes -> { mtimeMs, size })`,
 * now: `[{ path, mtimeMs, size }]`. A folder is told once when nothing is left of it and nothing was in the new one.
 */
export function renamedElsewhere(before, now) {
  const here = new Set(now.map((f) => f.path)), print = (f) => `${f.mtimeMs} ${f.size}`, base = (p) => p.slice(p.lastIndexOf('/') + 1);
  const gone = new Map();
  for (const [p, f] of before) if (!here.has(p) && f.size) gone.set(print(f), [...(gone.get(print(f)) || []), p]);
  if (!gone.size) return [];
  const come = new Map();
  for (const f of now) if (!before.has(f.path) && gone.has(print(f))) come.set(print(f), [...(come.get(print(f)) || []), f.path]);
  const moves = new Map(), whole = new Map();
  const isWhole = (from, to, key = `${from}\n${to}`) => {
    if (!whole.has(key)) whole.set(key, !now.some((f) => under(f.path, from) !== null) && ![...before.keys()].some((p) => under(p, to) !== null));
    return whole.get(key);
  };
  for (const [key, tos] of come) {
    const froms = gone.get(key);
    for (const to of tos) {
      const its = tos.length + froms.length === 2 ? froms : froms.filter((p) => base(p) === base(to));
      if (its.length !== 1 || (tos.length > 1 && tos.filter((p) => base(p) === base(to)).length > 1)) continue;
      const a = its[0].split('/'), b = to.split('/');
      while (a.length > 1 && b.length > 1 && a.at(-1) === b.at(-1)) { a.pop(); b.pop(); }
      const [from, into] = isWhole(a.join('/'), b.join('/')) ? [a.join('/'), b.join('/')] : [its[0], to];
      moves.set(`${from}\n${into}`, { from: `memory/notes/${from}`, to: `memory/notes/${into}` });
    }
  }
  return [...moves.values()];
}

/** The same, written down, but for what this app or another computer has written down already. */
export async function wereRenamedElsewhere(archiveDir, computer, moves) {
  const renames = (await readRenames(archiveDir)).reverse();
  const touches = (r, p) => under(p, r.from) !== null || under(p, r.to) !== null;
  const known = ({ from, to }) => {
    const last = renames.find((r) => touches(r, from) || touches(r, to)), rest = last ? under(from, last.from) : null;
    return rest !== null && same(last.to + rest, to);
  };
  const left = moves.filter((m) => !known(m));
  if (left.length) await wereRenamed(archiveDir, computer, left);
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
    } else if (went !== null && names.length && same(r.to + went, names.at(-1).name)) {
      names.at(-1).since = r.at; // the same once more, told by another computer that saw it later
      if (!went) lines.push(r);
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
