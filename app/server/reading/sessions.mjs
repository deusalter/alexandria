// Private to the reading clock. Neither the corpus nor the memory index reads here.
import fs from 'node:fs/promises';
import { lstatSync } from 'node:fs';
import { atomicWriteFile, holdsNow, safeResolve, untilKept } from '../fs-atomic.mjs';
import { readingClock } from './clock.mjs';

function location(root, month) {
  const parent = safeResolve(root, 'reading'), dir = safeResolve(parent, 'sessions');
  for (const folder of [parent, dir]) {
    const stat = lstatSync(folder, { throwIfNoEntry: false });
    if (stat && !stat.isDirectory()) throw new Error('Expected a reading folder.');
  }
  if (!month) return dir;
  if (!/^\d{4}-\d{2}$/.test(month)) throw new Error('Unknown month.');
  const file = safeResolve(dir, month + '.jsonl'), stat = lstatSync(file, { throwIfNoEntry: false });
  if (stat && !stat.isFile()) throw new Error('Expected a reading file.');
  return file;
}

async function read(root, month) {
  const file = location(root, month);
  let raw = null;
  try { raw = await fs.readFile(file, 'utf8'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  if (raw?.includes('\ufffd')) throw new Error('Unreadable reading file.');
  const lines = raw ? raw.split('\n') : [];
  if (lines.at(-1) === '') lines.pop();
  return { file, raw, lines };
}

function parse(text) {
  let row;
  try { row = JSON.parse(text); } catch { return null; }
  if (!row || !['read', 'listen', 'aside'].includes(row.kind) ||
      !['id', 'book', 'chapter', 'start', 'end'].every(k => typeof row[k] === 'string') ||
      !['from', 'to', 'seconds', 'words', 'pages', 'paceWords', 'paceSeconds'].every(k => Number.isFinite(row[k]) && row[k] >= 0) ||
      !(Date.parse(row.start) <= Date.parse(row.end)) || row.to - row.from !== row.words) return null;
  return row;
}

export async function sessions(root) {
  const rows = new Map();
  let names;
  try { names = await fs.readdir(location(root)); } catch (e) { if (e.code === 'ENOENT') return []; throw e; }
  for (const name of names.filter(s => /^\d{4}-\d{2}\.jsonl$/.test(s))) {
    const { lines } = await read(root, name.slice(0, 7));
    for (const text of lines) {
      const row = parse(text);
      if (row && !(rows.get(row.id)?.end >= row.end)) rows.set(row.id, row);
    }
  }
  return [...rows.values()].sort((a, b) => a.start.localeCompare(b.start));
}

function keep(root, row) {
  const month = row.start.slice(0, 7);
  return untilKept(async () => {
    const { file, raw, lines } = await read(root, month);
    const i = lines.findIndex(s => parse(s)?.id === row.id);
    lines[i < 0 ? lines.length : i] = JSON.stringify(row);
    await atomicWriteFile(file, lines.join('\n') + '\n', {
      lastLook() { location(root, month); holdsNow(file, raw); },
    });
  });
}

// A slow disk must never hold up a turn. Keep only the newest checkpoint per
// sitting while writing. Leave failed writes pending for the next pulse or flush.
export async function openClock(root, now = Date.now) {
  let writing;
  const pending = new Map();
  function flush() {
    if (writing) return writing;
    writing = (async () => {
      while (pending.size) {
        const [id, row] = pending.entries().next().value;
        await keep(root, row);
        if (pending.get(id) === row) pending.delete(id);
      }
    })().finally(() => { writing = null; });
    return writing;
  }
  const history = await sessions(root), totals = new Map();
  let last;
  function count(row, sign) {
    if (row.kind !== 'read') return;
    const total = totals.get(row.book) || { words: 0, seconds: 0 };
    total.words += sign * row.paceWords;
    total.seconds += sign * row.paceSeconds;
    totals.set(row.book, total);
  }
  for (const row of history) count(row, 1);
  const tick = readingClock({ now, history, save(row) {
    if (last?.id === row.id) count(last, -1);
    count(row, 1);
    last = row;
    pending.set(row.id, row);
  } });
  return {
    pace(book) {
      const t = totals.get(book);
      return t?.seconds >= 60 && t.words >= 60 ? t.words * 60 / t.seconds : null;
    },
    observe(...args) {
      tick(...args);
      if (pending.size && !writing) flush().catch(() => {});
    },
    flush,
  };
}
