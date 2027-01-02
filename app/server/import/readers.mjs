// Highlights as other reading programs keep them: KOReader (the file beside a book, and its export), Apple Books,
// Moon+ Reader, Hypothesis and Calibre's viewer. Each gives the same plain entries, which highlights.mjs then places
// by their words. Nothing in these files is ever run: KOReader's are Lua, and are read as the plain values they hold.
import { open } from 'node:fs/promises';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { todayIso } from '../fs-atomic.mjs';
import { decodeTextBuffer, httpError, stripSoftHyphens } from './common.mjs';

const text = (v) => stripSoftHyphens(typeof v === 'string' ? v : '').replace(/\r\n?/g, '\n').trim();
const isRecord = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const stem = (file) => path.posix.basename(String(file || '').replace(/\\/g, '/')).replace(/\.(?:calibre_\w+|[^.]{1,8})$/i, '');

/** The day of a moment, as it was where you are. Nothing for one that cannot be. */
function dayOf(ms) {
  const at = new Date(typeof ms === 'string' ? ms : Number(ms));
  return ms && at.getTime() > 0 && at.getFullYear() <= 2100 ? todayIso(at) : null;
}

/** '2024-03-05 21:14:09', as KOReader writes it, is already the day where you were. */
const dayIn = (v) => /^(\d{4}-\d{2}-\d{2})\b/.exec(String(v || ''))?.[1] || null;

function entry(source, { title, author, quote, note, date, location, tags }) {
  const [q, n] = [text(quote), text(note)];
  if (!q && !n) return null;
  const motifs = (Array.isArray(tags) ? tags : []).filter((t) => typeof t === 'string' && t.trim()).map((t) => t.trim());
  return {
    source, kind: n ? 'note' : 'highlight', bookTitle: text(title), bookAuthor: text(author).replace(/\s*\n\s*/g, ' & '),
    quote: q, note: n, date: date || null, location: location === undefined || location === null ? '' : String(location), ...(motifs.length ? { motifs } : {}),
  };
}

// ---------- KOReader ----------

/** The value a Lua file of plain values returns: tables, strings, numbers, true, false and nil, and nothing else. */
export function readLuaValue(source) {
  let i = 0;
  const wrong = () => httpError(400, 'Could not read this KOReader file. Check that it is not damaged.');
  const skip = () => {
    for (;;) {
      while (/\s/.test(source[i] || '')) i++;
      if (source.startsWith('--[[', i)) { const end = source.indexOf(']]', i); if (end < 0) throw wrong(); i = end + 2; }
      else if (source.startsWith('--', i)) { const end = source.indexOf('\n', i); i = end < 0 ? source.length : end + 1; }
      else return;
    }
  };
  const string = () => {
    const quote = source[i++];
    const bytes = []; // Lua's \195\169 are the bytes of one letter
    let plain = i;
    const take = (to) => { if (to > plain) bytes.push(Buffer.from(source.slice(plain, to))); };
    while (source[i] !== quote) {
      if (i >= source.length) throw wrong();
      if (source[i] !== '\\') { i++; continue; }
      take(i++);
      const code = /^\d{1,3}/.exec(source.slice(i, i + 3))?.[0];
      if (code) { bytes.push(Buffer.from([Number(code) & 255])); i += code.length; }
      else {
        const c = source[i++];
        if (c === '\r' && source[i] === '\n') i++;
        bytes.push(Buffer.from({ n: '\n', r: '\r', t: '\t', a: '', b: '', f: '', v: '' }[c] ?? (c === '\r' ? '\n' : c ?? '')));
      }
      plain = i;
    }
    take(i++);
    return Buffer.concat(bytes).toString('utf8');
  };
  const value = (depth) => {
    if (depth > 60) throw wrong();
    skip();
    if (source[i] === '"' || source[i] === "'") return string();
    if (source[i] === '{') return table(depth);
    const word = /^(?:true|false|nil|-?(?:0x[\da-f]+|(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?(?:\/0)?|inf|nan|math\.huge))/i.exec(source.slice(i, i + 40))?.[0];
    if (!word) throw wrong();
    i += word.length;
    return word === 'true' ? true : word === 'false' ? false : word === 'nil' ? null : Number(word) || 0;
  };
  const table = (depth) => {
    const out = new Map();
    let next = 1;
    i++;
    for (;;) {
      skip();
      if (source[i] === '}') { i++; return out; }
      let key = null;
      const name = /^([A-Za-z_]\w*)\s*=(?!=)/.exec(source.slice(i, i + 200));
      if (source[i] === '[') { i++; key = value(depth + 1); skip(); if (source[i++] !== ']') throw wrong(); skip(); if (source[i++] !== '=') throw wrong(); }
      else if (name) { key = name[1]; i += name[0].length; }
      out.set(key ?? next++, value(depth + 1));
      skip();
      if (source[i] === ',' || source[i] === ';') i++;
      else if (source[i] !== '}') throw wrong();
    }
  };
  skip();
  if (!/^return\b/.test(source.slice(i, i + 7))) throw wrong();
  i += 6;
  return value(0);
}

const inOrder = (table) => (table instanceof Map ? [...table].filter(([k]) => typeof k === 'number').sort((a, b) => a[0] - b[0]).map(([, v]) => v).filter((v) => v instanceof Map) : []);

/** The file KOReader keeps beside a book (metadata.epub.lua). Its place names the book when the file does not. */
export function parseKoreaderLua(source, filename = '') {
  const doc = readLuaValue(source.replace(/^\uFEFF/, ''));
  if (!(doc instanceof Map)) return [];
  const about = (name) => ['doc_props', 'stats'].map((t) => (doc.get(t) instanceof Map ? text(doc.get(t).get(name)) : '')).find((v) => v && v !== 'N/A') || '';
  // Beside its book the file lies in a folder of the book's name: "Moby Dick.sdr/metadata.epub.lua".
  const folder = /([^\\/]+)\.sdr[\\/][^\\/]+$/i.exec(filename)?.[1] || '';
  const book = { title: about('title') || stem(doc.get('doc_path')) || folder, author: about('authors') };
  const out = [];
  const add = (a, note) => out.push(entry('koreader', { ...book, quote: a.get('text'), note, date: dayIn(a.get('datetime')), location: a.get('pageref') ?? a.get('pageno') }));
  if (doc.get('annotations') instanceof Map) {
    // One without a drawer marks a page, and its text is the name of the chapter.
    for (const a of inOrder(doc.get('annotations'))) if (a.get('drawer')) add(a, a.get('note'));
    return out.filter(Boolean);
  }
  // Before 2024 the words stood in one table, and what you wrote about them in another, found by the same moment.
  const notes = new Map(inOrder(doc.get('bookmarks')).map((b) => [b.get('datetime'), text(b.get('text'))]));
  const pages = doc.get('highlight') instanceof Map ? [...doc.get('highlight')].filter(([k]) => typeof k === 'number').sort((a, b) => a[0] - b[0]) : [];
  for (const [page, items] of pages) {
    for (const h of inOrder(items)) {
      const when = h.get('datetime');
      const note = notes.get(when) || '';
      // KOReader's own filling ("Page 12 the words @ 2020-01-02 10:11:12") is nothing you wrote.
      add(new Map([...h, ['pageno', h.get('pageno') ?? page]]), !note || note.endsWith(`@ ${when}`) || note === text(h.get('text')) ? '' : note);
    }
  }
  return out.filter(Boolean);
}

export function parseKoreaderJson(doc) {
  return (Array.isArray(doc.documents) ? doc.documents : [doc]).filter(isRecord).flatMap((book) => (Array.isArray(book.entries) ? book.entries : []).filter(isRecord).map((e) => entry('koreader', {
    title: book.title || stem(book.file), author: book.author, quote: e.text, note: e.note, date: dayOf(Number(e.time) * 1000), location: e.page,
  }))).filter(Boolean);
}

// ---------- Moon+ Reader ----------

/** After a head, one block for each, begun by a line with only # on it, one field to a line. */
export function parseMoonReader(source) {
  return source.replace(/^\uFEFF/, '').split(/\r?\n#\r?\n/).slice(1).map((block) => {
    const f = block.split(/\r?\n/);
    if (f.length < 13) return null;
    const lines = (v) => v.replace(/<BR>/gi, '\n');
    return entry('moon-reader', { title: f[1] || stem(f[2]), quote: lines(f[12]), note: lines(f[11]), date: dayOf(Number(f[9])) });
  }).filter(Boolean);
}

// ---------- Hypothesis ----------

/** Its export, or what its address for programs answers. Only what you wrote yourself: a group's page has others' words too. */
export function parseHypothesis(doc) {
  const list = Array.isArray(doc) ? doc : doc.annotations || doc.rows;
  const you = typeof doc.export_userid === 'string' ? doc.export_userid : '';
  return list.filter((a) => isRecord(a) && !a.references?.length && (!you || !a.user || a.user === you)).map((a) => {
    const quote = (Array.isArray(a.target) ? a.target : []).flatMap((t) => (Array.isArray(t?.selector) ? t.selector : [])).find((s) => s?.type === 'TextQuoteSelector')?.exact;
    const title = [a.document?.title].flat().find((t) => typeof t === 'string' && t.trim());
    return entry('hypothesis', { title: title || a.uri, quote, note: a.text, date: dayOf(a.created), tags: a.tags });
  }).filter(Boolean);
}
const isHypothesis = (list) => Array.isArray(list) && list.some((a) => isRecord(a) && typeof a.uri === 'string' && Array.isArray(a.target));

// ---------- Calibre's viewer ----------

export function parseCalibreHighlights(doc, filename = '') {
  const one = doc.type === 'calibre_highlights';
  return (one ? doc.highlights : doc.annotations).filter(isRecord).map((a) => {
    const h = isRecord(a.annotation) ? a.annotation : a;
    if (h.removed || (h.type && h.type !== 'highlight')) return null;
    const item = entry('calibre', { title: a.title || (one ? stem(filename) : ''), author: [a.authors].flat().filter((x) => typeof x === 'string').join(' & '), quote: h.highlighted_text, note: h.notes, date: dayOf(h.timestamp) });
    const calibreKey = typeof a.calibreKey === 'string' && a.calibreKey.trim() ? a.calibreKey.trim() : '';
    return item && calibreKey ? { ...item, calibreKey } : item;
  }).filter(Boolean);
}

/** Which of these a JSON file is, or nothing for any other. */
function jsonKind(doc) {
  if (Array.isArray(doc)) return isHypothesis(doc) ? 'hypothesis-json' : null;
  if (!isRecord(doc)) return null;
  if (doc.type === 'calibre_highlights' && Array.isArray(doc.highlights)) return 'calibre-json';
  if (doc.type === 'calibre_annotation_collection' && Array.isArray(doc.annotations)) return 'calibre-json';
  if (('export_userid' in doc && Array.isArray(doc.annotations)) || isHypothesis(doc.annotations) || isHypothesis(doc.rows)) return 'hypothesis-json';
  const books = Array.isArray(doc.documents) ? doc.documents : [doc];
  return books.length && books.every((b) => isRecord(b) && Array.isArray(b.entries) && ('title' in b || 'file' in b)) && ('created_on' in doc || 'version' in doc) ? 'koreader-json' : null;
}

// ---------- Apple Books ----------

const APPLE_EPOCH = Date.UTC(2001, 0, 1);
const columns = (db, table) => new Set(db.prepare(`PRAGMA table_info(${table})`).all().map((r) => String(r.name)));

/** Its marks are in one database and the names of its books in another. Here a mark knows only the number of its book. */
function readAppleAnnotations(db) {
  const has = columns(db, 'ZAEANNOTATION');
  const col = (name) => (has.has(name) ? name : 'NULL');
  const rows = db.prepare(`SELECT ${col('ZANNOTATIONASSETID')} AS book, ${col('ZANNOTATIONSELECTEDTEXT')} AS quote, ${col('ZANNOTATIONNOTE')} AS note, ${col('ZANNOTATIONCREATIONDATE')} AS at
    FROM ZAEANNOTATION ${has.has('ZANNOTATIONDELETED') ? 'WHERE COALESCE(ZANNOTATIONDELETED, 0) = 0' : ''}`).all();
  return rows.map((r) => {
    const one = entry('apple-books', { quote: r.quote, note: r.note, date: Number.isFinite(r.at) ? dayOf(APPLE_EPOCH + r.at * 1000) : null });
    return one && r.book ? { ...one, bookRef: `apple:${r.book}` } : one;
  }).filter(Boolean);
}

/** The names of its books, by what a mark calls them. */
function readAppleLibrary(db) {
  const has = columns(db, 'ZBKLIBRARYASSET');
  const col = (name) => (has.has(name) ? name : 'NULL');
  return new Map(db.prepare(`SELECT ${col('ZASSETID')} AS id, ${col('ZTITLE')} AS title, ${col('ZAUTHOR')} AS author FROM ZBKLIBRARYASSET`).all()
    .filter((r) => r.id && r.title).map((r) => [`apple:${r.id}`, { title: text(String(r.title)), author: text(String(r.author || '')) }]));
}

/** What is missing at the end of a file cut short is read as nothing, without a word: its head says how long it should be. */
async function isWhole(file) {
  const fh = await open(file, 'r');
  try {
    const { buffer: head } = await fh.read(Buffer.alloc(100), 0, 100, 0);
    const page = head.readUInt16BE(16) === 1 ? 65536 : head.readUInt16BE(16);
    return head.readUInt32BE(24) !== head.readUInt32BE(92) || (await fh.stat()).size >= page * head.readUInt32BE(28);
  } finally {
    await fh.close();
  }
}

/** `file` is a copy: a database is written to when it is opened. */
export async function readAppleFile(file, kind) {
  let db = null;
  try {
    if (!(await isWhole(file))) throw new Error('It is cut short.');
    db = new DatabaseSync(file);
    return kind === 'apple-library' ? readAppleLibrary(db) : readAppleAnnotations(db);
  } catch {
    throw httpError(400, 'Could not read this Apple Books file. Check that it is not damaged.');
  } finally {
    try { db?.close(); } catch { /* never opened */ }
  }
}

// ---------- which is which ----------

const SOURCES = { 'koreader-lua': 'koreader', 'koreader-json': 'koreader', 'moon-reader': 'moon-reader', 'hypothesis-json': 'hypothesis', 'calibre-json': 'calibre', 'apple-books': 'apple-books', damaged: 'damaged', 'apple-library': 'apple-books' };
export const READER_FORMATS = Object.keys(SOURCES);
export const READER_EXTENSIONS = ['.lua', '.json', '.mrexpt', '.calibre_highlights', '.calibre_annotation_collection'];
export const sourceOf = (format) => SOURCES[format];

const parsed = (buf) => { try { return JSON.parse(decodeTextBuffer(buf)); } catch { return null; } };
function isLua(sample, ours) {
  let i = sample.startsWith('\uFEFF') ? 1 : 0;
  while (i < sample.length) {
    while (i < sample.length && /\s/.test(sample[i])) i++;
    if (sample.startsWith('--[[', i)) {
      const end = sample.indexOf(']]', i + 4);
      if (end < 0) return false;
      i = end + 2;
    } else if (sample.startsWith('--', i)) {
      const end = sample.indexOf('\n', i + 2);
      if (end < 0) return false;
      i = end + 1;
    } else {
      break;
    }
  }
  return /^return\s*\{/.test(sample.slice(i, i + 24)) && (ours || /\["(?:annotations|highlight|bookmarks|doc_props|doc_path)"\]/.test(sample));
}

const KOREADERS = /^metadata\.[a-z0-9]+\.lua$/i;

/** The kind of a file by its name and what is in it, or null when it is none of these. */
export function readerFormat(filename, buf) {
  const ext = path.extname(String(filename || '')).toLowerCase();
  if (buf.subarray(0, 15).toString('latin1') === 'SQLite format 3') return buf.includes('ZAEANNOTATION') ? 'apple-books' : buf.includes('ZBKLIBRARYASSET') ? 'apple-library' : null;
  if (ext === '.mrexpt') return 'moon-reader';
  if (ext === '.lua') {
    const ours = KOREADERS.test(path.basename(filename));
    return isLua(decodeTextBuffer(buf), ours) ? 'koreader-lua' : ours ? 'damaged' : null;
  }
  if (ext === '.json' || ext.startsWith('.calibre_')) {
    const doc = parsed(buf);
    return doc === null && (ext !== '.json' || HOLDS_HIGHLIGHTS.test(decodeTextBuffer(buf.subarray(0, 65536)))) ? 'damaged' : jsonKind(doc);
  }
  return null;
}

export function parseReaderFile(format, buf, filename) {
  if (format === 'damaged') throw httpError(400, 'Could not read this file. Check that it is not damaged.');
  if (format === 'koreader-lua') return parseKoreaderLua(decodeTextBuffer(buf), filename);
  if (format === 'koreader-json') return parseKoreaderJson(parsed(buf));
  if (format === 'moon-reader') return parseMoonReader(decodeTextBuffer(buf));
  if (format === 'hypothesis-json') return parseHypothesis(parsed(buf));
  return parseCalibreHighlights(parsed(buf), filename);
}

/** In a folder of yours, much that ends in .json or .lua is another program's own: only what holds highlights is taken. */
export async function belongsInFolder(file) {
  const name = path.basename(file).toLowerCase();
  if (name.endsWith('.lua')) return KOREADERS.test(name);
  if (!name.endsWith('.json')) return true;
  const fh = await open(file, 'r').catch(() => null);
  try {
    const { buffer, bytesRead } = (await fh?.read(Buffer.alloc(65536), 0, 65536, 0)) || { bytesRead: 0 };
    return bytesRead > 0 && HOLDS_HIGHLIGHTS.test(buffer.subarray(0, bytesRead).toString('utf8'));
  } catch {
    return false;
  } finally {
    await fh?.close().catch(() => {});
  }
}
/** In a folder, marks come after the books they stand in, and Apple Books' names of its books after its marks. */
export const orderInFolder = (name) => (/^BKLibrary.*\.sqlite$/i.test(name) ? 2 : /\.(?:lua|json|mrexpt|calibre_\w+|sqlite|csv)$|clippings\.txt$/i.test(name) ? 1 : 0);

// The same words, and the same order, are in ui/js/adding.js.
const HOLDS_HIGHLIGHTS = /"(?:export_userid|calibre_highlights|calibre_annotation_collection|TextQuoteSelector)"|"entries"\s*:\s*\[\s*\{(?:[^{}"]|"(?:[^"\\]|\\.)*")*?"(?:drawer|chapter|page)"\s*:/;
