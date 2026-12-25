// The thoughts of an archive, and what each of them says: weighed at once, and read in the background, a passage at a
// time (sentences.mjs), never while you type or turn pages, look at a graph or bring in books, and stopped when the app
// closes. What was read is kept in .alexandria/thoughts, a cache that can be deleted. Nothing of it goes to an agent, and
// what you made private is not read at all.
//
// A passage takes some 40 ms on one core. So of a book only its best thoughts are read, fewer of each when there are many
// books, and in this order: what you wrote and marked, the books you marked last, the books that came last.

import crypto from 'node:crypto';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { atomicWriteJson, safeResolve } from '../fs-atomic.mjs';
import { isImporting } from '../import/queue.mjs';
import { openSentences } from '../sentences.mjs';
import { yourDrafts, yourMarks, yourWords } from './look.mjs';
import { isBookDoc, loadPassages } from './passages.mjs';
import { getPowerStatus } from './power.mjs';
import { cuts, placeOf, weigh } from './thoughts.mjs';

const MADE = 1; // what is kept is made again when this changes
const LEAST = -1; // how much of a thought a passage has to hold (weigh)
const OF_A_BOOK = 600, OF_ALL_BOOKS = 40_000, OF_EACH = 60; // the best of a book; of so many books that this is too much, fewer, but never fewer than the last
const OF_YOURS = 900, OF_MARKS = 300; // the newest
const QUIET = 10_000; // ms since you last did something
const SAVED = 15_000; // ms between two savings
const FINE = 256; // steps of a number that is kept in a byte

const rooms = new Map(); // archive -> its thoughts in memory
export function roomOf(archiveDir) {
  const key = path.resolve(archiveDir);
  if (!rooms.has(key)) rooms.set(key, { dir: key, books: new Map(), own: null, ownNew: false, active: 0, reading: null, reader: null, stopped: false, read: 0, without: false, besideBooks: null, pairs: null, shown: new Map(), byThought: false, key: '', going: null, timer: null });
  return rooms.get(key);
}
/** You type, turn a page, or look at a graph. */
export const giveWay = (archiveDir) => { const room = rooms.get(path.resolve(archiveDir)); if (room) room.active = Date.now(); };
/** The app closes, or the archive. What was read since the last saving is read again another time. */
export function stopReading(archiveDir) {
  const key = path.resolve(archiveDir), room = rooms.get(key);
  if (!room) return;
  room.stopped = true;
  clearInterval(room.timer);
  room.reader?.close();
  rooms.delete(key);
}

const hash = (text) => crypto.createHash('sha1').update(text).digest('base64url').slice(0, 16);
const pack = (v) => Buffer.from(Int8Array.from(v, (x) => Math.max(-127, Math.min(127, Math.round(x * FINE)))).buffer).toString('base64');
const unpack = (s) => { const b = Buffer.from(s, 'base64'); return Float32Array.from(new Int8Array(b.buffer, b.byteOffset, b.length), (x) => x / FINE); };
const file = (room, name) => safeResolve(room.dir, '.alexandria', 'thoughts', name);
const kept = (room, name) => fsp.readFile(file(room, name), 'utf8').then(JSON.parse).then((x) => (x?.made === MADE ? x : null), () => null);

const weighedOnce = new Map(); // a passage of yours -> its thoughts: only what is new is weighed again
function weighed(model, text) {
  let got = weighedOnce.get(text);
  if (!got) {
    if (weighedOnce.size > 20_000) weighedOnce.clear();
    got = cuts(text).map(([start, end]) => ({ start, text: text.slice(start, end) })).map((t) => ({ ...t, z: weigh(model, t.text) })).filter((t) => t.z > LEAST);
    weighedOnce.set(text, got);
  }
  return got;
}
const thought = (p, start, text, z, v = null) => ({ p, text, z, v, start: p.charOffset + start, end: p.charOffset + start + text.length, at: `${p.ref}@${p.charOffset + start}` });

/** Thoughts of your own notes and drafts, the newest first, and of the paragraphs you marked. */
async function ofYours(room, archiveDir, idx, cache, model, maybeYield, may) {
  if (!room.own) room.own = new Map(Object.entries((await kept(room, 'yours.json'))?.said || {}).map(([k, v]) => [k, unpack(v)]));
  const out = [];
  for (const [list, most] of [[yourWords, OF_YOURS], [yourDrafts, OF_YOURS], [yourMarks, OF_MARKS]]) {
    let n = 0;
    for await (const p of list(archiveDir, idx, cache, maybeYield)) {
      if (!may(p)) continue;
      for (const t of weighed(model, p.text)) { const x = thought(p, t.start, t.text, t.z); x.id = hash(t.text); x.v = room.own.get(x.id) || null; out.push(x); n += 1; }
      await maybeYield();
      if (n >= most) break;
    }
  }
  return out;
}

/** The best thoughts of every book: looked for in it once, and again only when a file of it has changed. */
async function ofBooks(room, archiveDir, idx, cache, model, maybeYield) {
  const { db } = idx, folders = new Map(), files = new Map(), came = new Map();
  for (const f of db.prepare("SELECT rel_path, mtime_ms, size FROM files WHERE rel_path >= 'books/' AND rel_path < 'books0'").all()) {
    const folder = f.rel_path.split('/')[1];
    files.set(folder, `${files.get(folder) || ''}${Math.round(f.mtime_ms)}.${f.size},`);
    came.set(folder, Math.max(came.get(folder) || 0, f.mtime_ms));
  }
  const marked = new Map(db.prepare("SELECT text_id, MAX(date) AS date FROM annotations WHERE text_id IS NOT NULL GROUP BY text_id").all().map((r) => [r.text_id, r.date]));
  for (const d of cache.docs.values()) if (isBookDoc(d)) { const t = cache.textsById.get(d.text_id); if (t) folders.set(t.dirName, [...(folders.get(t.dirName) || []), d]); }
  for (const folder of room.books.keys()) if (!folders.has(folder)) room.books.delete(folder);
  for (const [folder, docs] of folders) {
    const at = hash(files.get(folder) || ''), last = docs.map((d) => marked.get(d.text_id) || '').sort().at(-1);
    const had = room.books.get(folder);
    if (had?.at === at) { had.last = last; continue; }
    const place = (x, v) => {
      const meta = cache.textsById.get(x.textId), work = meta && cache.worksById.get(meta.workId);
      return work && thought({ ref: x.ref, textId: x.textId, blockId: x.ref, kind: 'book', provenance: 'book', workId: work.id, title: work.short || work.title, author: work.author, year: work.year, place: meta.short || meta.title || '', text: x.text, rawText: x.text, charOffset: x.start }, 0, x.text, x.z, v);
    };
    const was = await kept(room, `${folder}.json`);
    let list = was?.at === at ? was.list : null;
    if (!list) {
      const all = [], said = new Map((was?.list || []).filter((x) => x.v).map((x) => [x.text, x.v]));
      for (const doc of docs) for (const p of await loadPassages(archiveDir, idx, cache, [doc], maybeYield)) {
        for (const [start, end] of cuts(p.text)) { const text = p.text.slice(start, end), z = weigh(model, text); if (z > LEAST) all.push({ ref: p.ref, textId: p.textId, start: p.charOffset + start, text, z: Number(z.toFixed(2)) }); }
        await maybeYield();
      }
      list = all.sort((a, b) => b.z - a.z).slice(0, OF_A_BOOK).map((x) => (said.has(x.text) ? { ...x, v: said.get(x.text) } : x));
    }
    const thoughts = [];
    for (const x of list) { const t = place(x, x.v ? unpack(x.v) : null); if (t) thoughts.push(t); await maybeYield(); }
    room.books.set(folder, { at, last, came: came.get(folder) || 0, list: thoughts, changed: was?.at !== at });
  }
  const books = [...room.books.values()].sort((a, b) => String(b.last || '').localeCompare(String(a.last || '')) || b.came - a.came);
  const each = Math.max(OF_EACH, Math.min(OF_A_BOOK, Math.floor(OF_ALL_BOOKS / Math.max(1, books.length))));
  return books.flatMap((b) => b.list.slice(0, each));
}

/** { yours, books }: every thought with what it says in v, or null when that has not been read yet. may(p): whether a
    passage may be read. What was kept of one that is private, or gone, goes too. */
export async function thoughtsOf(archiveDir, idx, cache, model, maybeYield, may = () => true) {
  const room = roomOf(archiveDir);
  const yours = await ofYours(room, archiveDir, idx, cache, model, maybeYield, may);
  const books = yours.length ? (await ofBooks(room, archiveDir, idx, cache, model, maybeYield)).filter((t) => may(t.p)) : [];
  const here = new Set(yours.map((t) => t.id));
  if ([...room.own.keys()].some((id) => !here.has(id))) room.ownNew = true;
  if (!room.reading) await save(room, yours).catch(() => {});
  const folders = new Set([...cache.textsById.values()].map((t) => `${t.dirName}.json`));
  for (const name of idx.isColdIndexing() ? [] : await fsp.readdir(path.dirname(file(room, 'yours.json'))).catch(() => [])) {
    if (name !== 'yours.json' && name.endsWith('.json') && !folders.has(name)) await fsp.rm(file(room, name), { force: true }).catch(() => {});
  }
  return { yours, books };
}

async function save(room, yours) {
  if (room.ownNew) {
    const here = new Set(yours.map((t) => t.id));
    for (const id of room.own.keys()) if (!here.has(id)) room.own.delete(id); // you wrote it differently since
    room.ownNew = false;
    await atomicWriteJson(file(room, 'yours.json'), { made: MADE, said: Object.fromEntries([...room.own].map(([k, v]) => [k, pack(v)])) });
  }
  for (const [folder, b] of room.books) {
    if (!b.changed || room.stopped) continue;
    b.changed = false;
    await atomicWriteJson(file(room, `${folder}.json`), { made: MADE, at: b.at, list: b.list.map((t) => ({ ref: t.p.ref, textId: t.p.textId, start: t.start, text: t.text, z: t.z, ...(t.v ? { v: pack(t.v) } : {}) })) });
  }
}

const rest = (ms) => new Promise((r) => { setTimeout(r, ms).unref(); });
/** Until you have done nothing for a while, no book is coming in, and the computer is not on its battery. */
async function quiet(room, quietFor) {
  while (!room.stopped) {
    const ms = room.active + quietFor - Date.now();
    if (ms > 0) await rest(ms);
    else if (isImporting(room.dir)) await rest(Math.max(50, quietFor / 5));
    else if ((await getPowerStatus()).onBattery) await rest(60_000);
    else return;
  }
}

/** Reads what has not been read yet. One reading at a time; its end is a promise, true when something was read. */
export function readOn(archiveDir, { yours, books }, { patient = true, quietFor = QUIET, open = openSentences } = {}) {
  const room = roomOf(archiveDir);
  if (room.reading || room.without) return room.reading;
  const todo = [...yours, ...books].filter((t) => !t.v);
  if (!todo.length) return null;
  room.reading = (async () => {
    if (patient) await quiet(room, quietFor);
    if (room.stopped) return false;
    room.reader = await open(archiveDir);
    if (!room.reader) { room.without = true; return false; }
    const bookOf = new Map([...room.books.values()].flatMap((b) => b.list.map((t) => [t, b])));
    let saved = Date.now(), n = 0;
    for (const t of todo) {
      if (patient) await quiet(room, quietFor);
      if (room.stopped) return false;
      const known = t.id && room.own.get(t.id), said = known || await room.reader.encode(t.text);
      if (!said) return n > 0;
      t.v = known || unpack(pack(placeOf(said)));
      if (t.id) { room.own.set(t.id, t.v); room.ownNew = true; } else bookOf.get(t).changed = true;
      room.read += 1;
      n += 1;
      if (Date.now() - saved > SAVED) { await save(room, yours).catch(() => {}); saved = Date.now(); }
    }
    await save(room, yours).catch(() => {}); // a cache
    return n > 0;
  })().finally(() => { room.reader?.close(); room.reader = null; room.reading = null; });
  return room.reading;
}
