// Private to the reading clock. Neither the corpus nor the memory index reads here.
import fs from 'node:fs/promises';
import { lstatSync } from 'node:fs';
import { atomicWriteFile, holdsNow, safeResolve, trashNameStart, untilKept } from '../fs-atomic.mjs';
import { httpError } from '../http.mjs';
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
      !/^[1-9]\d{3}-/.test(row.start) || !(Date.parse(row.start) < Date.parse(row.end)) ||
      Date.parse(row.end) - Date.parse(row.start) > 48 * 3600000 || row.to - row.from !== row.words) return null;
  // Extra fields from an edited file stay on disk. They are never sent to the window.
  const { id, book, chapter, start, end, kind, from, to, seconds, words, pages, printed, paceWords, paceSeconds } = row;
  return { id, book, chapter, start, end, kind, from, to, seconds, words, pages, printed: printed === true, paceWords, paceSeconds };
}

async function months(root) {
  let names;
  try { names = await fs.readdir(location(root)); } catch (e) { if (e.code === 'ENOENT') return []; throw e; }
  return names.filter(s => /^\d{4}-\d{2}\.jsonl$/.test(s)).map(s => s.slice(0, 7));
}

const fileCache = new Map(); // file path -> { size, mtimeMs, ctimeMs, rows }
const FILE_CACHE_MAX = 256;

function dropCached(file) {
  fileCache.delete(file);
}

async function readParsed(root, month) {
  const file = location(root, month);
  const stat = lstatSync(file, { throwIfNoEntry: false });
  if (!stat) { fileCache.delete(file); return []; }
  const hit = fileCache.get(file);
  if (hit && hit.size === stat.size && hit.mtimeMs === stat.mtimeMs && hit.ctimeMs === stat.ctimeMs) {
    return hit.rows;
  }
  const { lines } = await read(root, month);
  const parsed = [];
  for (const text of lines) {
    const row = parse(text);
    if (row) parsed.push(row);
  }
  if (fileCache.size >= FILE_CACHE_MAX && !fileCache.has(file)) {
    fileCache.delete(fileCache.keys().next().value);
  }
  fileCache.set(file, { size: stat.size, mtimeMs: stat.mtimeMs, ctimeMs: stat.ctimeMs, rows: parsed });
  return parsed;
}

export async function hasReadingHistory(root) {
  for (const month of await months(root)) {
    try {
      const parsed = await readParsed(root, month);
      if (parsed.length > 0) return true;
    } catch {}
  }
  return false;
}

export async function sessions(root, { forPace = false } = {}) {
  const rows = new Map();
  for (const month of await months(root)) {
    let parsed;
    try { parsed = await readParsed(root, month); }
    catch (e) { if (forPace) continue; throw e; }
    for (const row of parsed) {
      const was = rows.get(row.id);
      if (!was || was.end < row.end || (was.end === row.end && was.paceSeconds < row.paceSeconds)) rows.set(row.id, row);
    }
  }
  return [...rows.values()].sort((a, b) => a.start.localeCompare(b.start));
}

function bin(root, name) {
  if (typeof name !== 'string' || !/^\d{8}T\d{9}Z-[0-9a-f]{8}-reading-sessions\.jsonl$/.test(name)) throw httpError(400, 'Which sitting?');
  const folder = safeResolve(root, '.trash'), file = safeResolve(folder, name);
  const dir = lstatSync(folder, { throwIfNoEntry: false }), entry = lstatSync(file, { throwIfNoEntry: false });
  if ((dir && !dir.isDirectory()) || (entry && !entry.isFile())) throw httpError(409, 'The trash cannot be opened.');
  return file;
}

const rewrite = async (root, month, { file, raw }, lines) => {
  await atomicWriteFile(file, lines.length ? lines.join('\n') + '\n' : '', {
    lastLook() { location(root, month); holdsNow(file, raw); },
  });
  dropCached(file);
};

// Save the complete selection in one file before changing a single month. A failed
// write partway through is recoverable by the same Step back as a successful one.
export async function removeReading(root, selection) {
  const { id, all } = selection || {};
  if (!(all === true && id === undefined) && !(all === undefined && typeof id === 'string' && id)) throw httpError(400, 'Which sitting?');
  const cuts = [], out = [];
  for (const month of await months(root)) {
    const source = await read(root, month);
    const lines = source.lines.filter((line, i) => {
      const row = parse(line);
      if (!row || (!all && row.id !== id)) return true;
      out.push(JSON.stringify({ month, i, line }));
      return false;
    });
    if (lines.length !== source.lines.length) cuts.push({ month, source, lines });
  }
  if (!out.length) throw httpError(404, 'That reading is no longer here.');
  const trash = trashNameStart() + 'reading-sessions.jsonl';
  await atomicWriteFile(bin(root, trash), out.join('\n') + '\n', { lastLook() { holdsNow(bin(root, trash), null); } });
  try {
    for (const { month, source, lines } of cuts) await rewrite(root, month, source, lines);
  } catch { return { trash, incomplete: true }; }
  return { trash };
}

export async function trimReading(root, selection) {
  const { id, seconds } = selection || {};
  if (typeof id !== 'string' || !id || !Number.isFinite(seconds) || seconds < 60) throw httpError(400, 'How much reading time?');
  const kept = Math.round(seconds);
  const cuts = [], out = [];
  for (const month of await months(root)) {
    const source = await read(root, month);
    let changed = false;
    const lines = source.lines.map((line, i) => {
      const row = parse(line);
      if (!row || row.id !== id) return line;
      if (kept >= row.seconds) throw httpError(400, 'That sitting is already shorter.');
      out.push(JSON.stringify({ month, i, line }));
      changed = true;
      const startMs = Date.parse(row.start);
      const ratio = row.paceSeconds > 0 ? Math.min(1, kept / row.paceSeconds) : 0;
      const next = {
        ...row,
        seconds: kept,
        end: new Date(startMs + kept * 1000).toISOString(),
        paceSeconds: Math.min(row.paceSeconds, kept),
        paceWords: row.paceSeconds > 0 ? Math.round(row.paceWords * ratio) : 0,
      };
      return JSON.stringify(next);
    });
    if (changed) cuts.push({ month, source, lines });
  }
  if (!out.length) throw httpError(404, 'That reading is no longer here.');
  const trash = trashNameStart() + 'reading-sessions.jsonl';
  await atomicWriteFile(bin(root, trash), out.join('\n') + '\n', { lastLook() { holdsNow(bin(root, trash), null); } });
  try {
    for (const { month, source, lines } of cuts) await rewrite(root, month, source, lines);
  } catch { return { trash, incomplete: true }; }
  return { trash };
}

export async function restoreReading(root, trash) {
  const byMonth = new Map();
  try {
    const raw = await fs.readFile(bin(root, trash), 'utf8');
    for (const text of raw.trimEnd().split('\n')) {
      const { month, i, line } = JSON.parse(text);
      if (typeof month !== 'string' || !Number.isSafeInteger(i) || i < 0 || typeof line !== 'string' || /[\n\ufffd]/.test(line) || !parse(line))
        throw httpError(409, 'This reading cannot be restored.');
      location(root, month);
      if (!byMonth.has(month)) byMonth.set(month, []);
      byMonth.get(month).push({ i, line });
    }
  } catch (e) {
    if (e.statusCode) throw e;
    if (e.code === 'ENOENT') throw httpError(404, 'This reading is no longer in the trash.');
    throw httpError(409, 'This reading cannot be restored.');
  }
  for (const [month, back] of byMonth) await untilKept(async () => {
    const source = await read(root, month), { lines } = source;
    let changed = false;
    for (const { i, line } of back) {
      const rowId = parse(line).id;
      const existing = lines.findIndex(l => parse(l)?.id === rowId);
      if (existing >= 0) {
        if (lines[existing] !== line) { lines[existing] = line; changed = true; }
      } else {
        lines.splice(i, 0, line);
        changed = true;
      }
    }
    if (changed) await rewrite(root, month, source, lines);
  });
  return { restored: true };
}

function keep(root, row, withdraw) {
  const month = row.start.slice(0, 7);
  return untilKept(async () => {
    const { file, raw, lines } = await read(root, month);
    const i = lines.findIndex(s => parse(s)?.id === row.id);
    if (withdraw) {
      const old = parse(lines[i]);
      if (!old || old.start !== row.start || old.paceSeconds || old.end > row.end) return;
      lines.splice(i, 1);
    } else lines[i < 0 ? lines.length : i] = JSON.stringify(row);
    await rewrite(root, month, { file, raw }, lines);
  });
}

// A slow disk must never hold up a turn. Keep only the newest checkpoint per
// sitting while writing. Leave failed writes pending for the next pulse or flush.
export async function openClock(root, now = Date.now) {
  let writing;
  const pending = new Map();
  function flush() {
    if (writing) return writing.then(() => pending.size ? flush() : undefined);
    writing = (async () => {
      let error;
      for (const [id, item] of pending) {
        try { await keep(root, item.row, item.withdraw); }
        catch (e) { error = e; continue; }
        if (pending.get(id) === item) pending.delete(id);
        else { const next = pending.get(id); pending.delete(id); pending.set(id, next); }
      }
      if (error) throw error;
    })().finally(() => { writing = null; });
    return writing;
  }
  const history = await sessions(root, { forPace: true }), totals = new Map(), ids = new Set(history.map(r => r.id));
  let last;
  function count(row, sign) {
    if (row.kind !== 'read') return;
    const total = totals.get(row.book) || { words: 0, seconds: 0 };
    total.words += sign * row.paceWords;
    total.seconds += sign * row.paceSeconds;
    totals.set(row.book, total);
  }
  for (const row of history) count(row, 1);
  const tick = readingClock({ now, history, save(row, withdraw) {
    if (last?.id === row.id) count(last, -1);
    if (withdraw) ids.delete(row.id);
    else { count(row, 1); ids.add(row.id); }
    last = withdraw ? null : row;
    pending.set(row.id, { row, withdraw });
  } });
  return {
    any() {
      return ids.size > 0;
    },
    pace(book) {
      const t = totals.get(book);
      return t?.seconds >= 60 && t.words >= 60 ? t.words * 60 / t.seconds : null;
    },
    current() {
      return tick.current ? tick.current() : null;
    },
    observe(...args) {
      tick(...args);
      if (pending.size && !writing) flush().catch(() => {});
    },
    flush,
  };
}
