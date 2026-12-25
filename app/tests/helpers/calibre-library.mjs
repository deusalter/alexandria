// A small Calibre library for tests: metadata.db and a folder for each book, as Calibre keeps them.
import fs from 'node:fs/promises';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import zlib from 'node:zlib';

const crcOf = (buf) => { let c = 0xffffffff; for (const b of buf) { c ^= b; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; } return (c ^ 0xffffffff) >>> 0; };
function chunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0); out.write(type, 4, 'ascii'); data.copy(out, 8);
  out.writeUInt32BE(crcOf(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}
/** A picture of one colour, 4 by 6. */
export function picture([r, g, b] = [32, 74, 90]) {
  const head = Buffer.from([0, 0, 0, 4, 0, 0, 0, 6, 8, 2, 0, 0, 0]);
  const rows = Buffer.concat(Array.from({ length: 6 }, () => Buffer.from([0, ...Array.from({ length: 4 }, () => [r, g, b]).flat()])));
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}

/** books: [{ title, author, series?, index?, tags?, cover?, files: { epub: bytes, … }, marks?: [{ text, note?, user? }] }]. Their ids count from 1. */
export async function calibreLibrary(dir, books) {
  await fs.mkdir(dir, { recursive: true });
  const db = new DatabaseSync(path.join(dir, 'metadata.db'));
  db.exec(`
    CREATE TABLE books (id INTEGER PRIMARY KEY, title TEXT, sort TEXT, pubdate TEXT, series_index REAL DEFAULT 1.0, author_sort TEXT, isbn TEXT DEFAULT '', path TEXT, has_cover BOOL DEFAULT 0, uuid TEXT);
    CREATE TABLE authors (id INTEGER PRIMARY KEY, name TEXT, sort TEXT); CREATE TABLE books_authors_link (id INTEGER PRIMARY KEY, book INTEGER, author INTEGER);
    CREATE TABLE series (id INTEGER PRIMARY KEY, name TEXT, sort TEXT); CREATE TABLE books_series_link (id INTEGER PRIMARY KEY, book INTEGER, series INTEGER);
    CREATE TABLE tags (id INTEGER PRIMARY KEY, name TEXT); CREATE TABLE books_tags_link (id INTEGER PRIMARY KEY, book INTEGER, tag INTEGER);
    CREATE TABLE languages (id INTEGER PRIMARY KEY, lang_code TEXT); CREATE TABLE books_languages_link (id INTEGER PRIMARY KEY, book INTEGER, lang_code INTEGER, item_order INTEGER DEFAULT 0);
    CREATE TABLE publishers (id INTEGER PRIMARY KEY, name TEXT); CREATE TABLE books_publishers_link (id INTEGER PRIMARY KEY, book INTEGER, publisher INTEGER);
    CREATE TABLE comments (id INTEGER PRIMARY KEY, book INTEGER, text TEXT); CREATE TABLE identifiers (id INTEGER PRIMARY KEY, book INTEGER, type TEXT, val TEXT);
    CREATE TABLE data (id INTEGER PRIMARY KEY, book INTEGER, format TEXT, uncompressed_size INTEGER, name TEXT);
    CREATE TABLE annotations (id INTEGER PRIMARY KEY, book INTEGER, format TEXT, user_type TEXT, user TEXT, timestamp REAL, annot_id TEXT, annot_type TEXT, annot_data TEXT, searchable_text TEXT DEFAULT '');
    BEGIN`);
  const ids = { authors: new Map(), series: new Map(), tags: new Map() };
  const idOf = (table, name) => {
    if (!ids[table].has(name)) { ids[table].set(name, ids[table].size + 1); db.prepare(`INSERT INTO ${table} (id, name) VALUES (?, ?)`).run(ids[table].size, name); }
    return ids[table].get(name);
  };
  for (const [i, b] of books.entries()) {
    const id = i + 1, rel = `${b.author}/${b.title} (${id})`, name = `${b.title} - ${b.author}`;
    await fs.mkdir(path.join(dir, rel), { recursive: true });
    db.prepare('INSERT INTO books (id, title, sort, pubdate, series_index, author_sort, path, has_cover) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(id, b.title, b.title, '1924-05-01 00:00:00+00:00', b.index || 1, b.author, rel, b.cover ? 1 : 0);
    db.prepare('INSERT INTO books_authors_link (book, author) VALUES (?, ?)').run(id, idOf('authors', b.author));
    if (b.series) db.prepare('INSERT INTO books_series_link (book, series) VALUES (?, ?)').run(id, idOf('series', b.series));
    for (const tag of b.tags || []) db.prepare('INSERT INTO books_tags_link (book, tag) VALUES (?, ?)').run(id, idOf('tags', tag));
    if (b.cover) await fs.writeFile(path.join(dir, rel, 'cover.png'), picture());
    for (const [n, m] of (b.marks || []).entries()) {
      const data = { type: 'highlight', uuid: `u-${id}-${n}`, highlighted_text: m.text, ...(m.note ? { notes: m.note } : {}), timestamp: '2024-03-05T21:14:09.000Z', style: { kind: 'color', type: 'builtin', which: 'yellow' }, start_cfi: '/2/4', end_cfi: '/2/6', spine_index: 0 };
      db.prepare("INSERT INTO annotations (book, format, user_type, user, timestamp, annot_id, annot_type, annot_data) VALUES (?, 'EPUB', ?, ?, 0, ?, 'highlight', ?)").run(id, m.user ? 'web' : 'local', m.user || 'viewer', data.uuid, JSON.stringify(data));
    }
    for (const [ext, bytes] of Object.entries(b.files)) {
      await fs.writeFile(path.join(dir, rel, `${name}.${ext}`), bytes);
      db.prepare('INSERT INTO data (book, format, uncompressed_size, name) VALUES (?, ?, ?, ?)').run(id, ext.toUpperCase(), bytes.length, name);
    }
  }
  db.exec('COMMIT'); db.close();
}
