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

export async function sessions(root, { forPace = false } = {}) {
  const rows = new Map();
  for (const month of await months(root)) {
    let lines;
    try { ({ lines } = await read(root, month)); }
    catch (e) { if (forPace) continue; throw e; }
    for (const text of lines) {
      const row = parse(text);
      if (!row) continue;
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

const rewrite = (root, month, { file, raw }, lines) => atomicWriteFile(file, lines.length ? lines.join('\n') + '\n' : '', {
  lastLook() { location(root, month); holdsNow(file, raw); },
});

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
  if (typeof id !== 'string' || !id || !Number.isFinite(seconds) || seconds < 60) throw httpError(400, 'How long was this sitting?');
  const nextSeconds = Math.round(seconds);
  const cuts = [], out = [];
  let latest = null, latestRaw = null, targetMonth = null;
  for (const month of await months(root)) {
    const source = await read(root, month);
    const matching = [];
    source.lines.forEach((line, i) => {
      const row = parse(line);
      if (!row || row.id !== id) return;
      matching.push({ i, line, row });
      if (!latest || latest.end < row.end || (latest.end === row.end && latest.paceSeconds < row.paceSeconds)) {
        latest = row; latestRaw = JSON.parse(line); targetMonth = month;
      }
    });
    if (matching.length) cuts.push({ month, source, matching });
  }
  if (!latest) throw httpError(404, 'That reading is no longer here.');
  if (nextSeconds >= Math.round(latest.seconds)) throw httpError(400, 'Choose a shorter length than the recorded sitting.');
  const nextEnd = new Date(Date.parse(latest.start) + nextSeconds * 1000).toISOString();
  const nextPaceSeconds = latest.paceSeconds > 0 ? Math.min(latest.paceSeconds, nextSeconds) : 0;
  const trimmedRaw = { ...latestRaw, seconds: nextSeconds, end: nextEnd, paceSeconds: nextPaceSeconds };
  const trimmedLine = JSON.stringify(trimmedRaw);
  const trimmedRow = parse(trimmedLine);
  if (!trimmedRow) throw httpError(400, 'How long was this sitting?');
  const writes = [];
  for (const { month, source, matching } of cuts) {
    for (const { i, line } of matching) out.push(JSON.stringify({ month, i, line, replaced: true }));
    const firstIdx = matching[0].i;
    const lines = [];
    source.lines.forEach((line, i) => {
      const row = parse(line);
      if (row && row.id === id) {
        if (month === targetMonth && i === firstIdx) lines.push(trimmedLine);
        return;
      }
      lines.push(line);
    });
    writes.push({ month, source, lines });
  }
  const trash = trashNameStart() + 'reading-sessions.jsonl';
  await atomicWriteFile(bin(root, trash), out.join('\n') + '\n', { lastLook() { holdsNow(bin(root, trash), null); } });
  try {
    for (const { month, source, lines } of writes) await rewrite(root, month, source, lines);
  } catch { return { trash, row: trimmedRow, incomplete: true }; }
  return { trash, row: trimmedRow };
}

export async function restoreReading(root, trash) {
  const byMonth = new Map();
  try {
    const raw = await fs.readFile(bin(root, trash), 'utf8');
    for (const text of raw.trimEnd().split('\n')) {
      const { month, i, line, replaced } = JSON.parse(text);
      if (typeof month !== 'string' || !Number.isSafeInteger(i) || i < 0 || typeof line !== 'string' || /[\n\ufffd]/.test(line) || !parse(line))
        throw httpError(409, 'This reading cannot be restored.');
      location(root, month);
      if (!byMonth.has(month)) byMonth.set(month, []);
      byMonth.get(month).push({ i, line, replaced: replaced === true });
    }
  } catch (e) {
    if (e.statusCode) throw e;
    if (e.code === 'ENOENT') throw httpError(404, 'This reading is no longer in the trash.');
    throw httpError(409, 'This reading cannot be restored.');
  }
  for (const [month, back] of byMonth) await untilKept(async () => {
    const source = await read(root, month), lines = [...source.lines];
    const replacedIds = new Set(back.filter(b => b.replaced).map(b => parse(b.line).id));
    if (replacedIds.size) {
      const alreadyExact = back.every(b => !b.replaced || lines.includes(b.line));
      if (!alreadyExact) {
        for (let k = lines.length - 1; k >= 0; k--) {
          if (replacedIds.has(parse(lines[k])?.id)) lines.splice(k, 1);
        }
      }
    }
    const present = new Set(lines.map(line => parse(line)?.id));
    for (const { i, line } of back) if (!present.has(parse(line).id)) lines.splice(Math.min(i, lines.length), 0, line);
    const same = lines.length === source.lines.length && lines.every((l, idx) => l === source.lines[idx]);
    if (!same) await rewrite(root, month, source, lines);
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
  const history = await sessions(root, { forPace: true }), totals = new Map();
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
    if (!withdraw) count(row, 1);
    last = withdraw ? null : row;
    pending.set(row.id, { row, withdraw });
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
