// Highlights as other reading programs keep them: KOReader (the file beside a book, and its export), Apple Books,
// Moon+ Reader, Hypothesis and Calibre's viewer. Each gives the same plain entries, which highlights.mjs then places
// by their words. Nothing in these files is ever run: KOReader's are Lua, and are read as the plain values they hold.
import path from 'node:path';
import zlib from 'node:zlib';

import { todayIso } from '../fs-atomic.mjs';
import { httpError, stripSoftHyphens } from './common.mjs';

const MOST_UNPACKED = 64 * 1024 * 1024;
const text = (v) => stripSoftHyphens(typeof v === 'string' ? v : '').replace(/\r\n?/g, '\n').trim();
const isRecord = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const stem = (file) => path.posix.basename(String(file || '').replace(/\\/g, '/')).replace(/\.[^.]{1,8}$/, '');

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
    const word = /^(?:true|false|nil|-?(?:0x[\da-f]+|(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?|inf|nan|math\.huge))/i.exec(source.slice(i, i + 40))?.[0];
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

/** The file KOReader keeps beside a book (metadata.epub.lua). `filename` names the book when the file does not. */
export function parseKoreaderLua(source, filename = '') {
  const doc = readLuaValue(source.replace(/^\uFEFF/, ''));
  if (!(doc instanceof Map)) return [];
  const props = doc.get('doc_props') instanceof Map ? doc.get('doc_props') : new Map();
  const own = /^metadata\.[a-z0-9]+\.lua$/i.test(path.basename(filename)) ? '' : stem(filename);
  const book = { title: text(props.get('title')) || stem(doc.get('doc_path')) || own, author: props.get('authors') };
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

const MOON_HEAD = /^\d+\r?\n(?:indent|trim):(?:true|false)\r?\n/;
/** Sent by hand it is plain text; the copies it keeps for itself (.an) are packed. */
export function unpackMoon(buf) {
  if (buf[0] !== 0x78) return buf;
  try { return zlib.inflateSync(buf, { maxOutputLength: MOST_UNPACKED }); } catch { return buf; }
}
export const looksLikeMoon = (sample) => MOON_HEAD.test(sample.replace(/^\uFEFF/, ''));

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
    return entry('calibre', { title: a.title || (one ? stem(filename) : ''), author: [a.authors].flat().filter((x) => typeof x === 'string').join(' & '), quote: h.highlighted_text, note: h.notes, date: dayOf(h.timestamp) });
  }).filter(Boolean);
}

/** Which of these a JSON file is, or nothing for any other. */
export function jsonKind(doc) {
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

/** Its marks are in one database and the names of its books in another; `titles` has the second, by the book's own number. */
export function readAppleAnnotations(db, titles = new Map()) {
  const has = columns(db, 'ZAEANNOTATION');
  const col = (name) => (has.has(name) ? name : 'NULL');
  const rows = db.prepare(`SELECT ${col('ZANNOTATIONASSETID')} AS book, ${col('ZANNOTATIONSELECTEDTEXT')} AS quote, ${col('ZANNOTATIONNOTE')} AS note, ${col('ZANNOTATIONCREATIONDATE')} AS at
    FROM ZAEANNOTATION ${has.has('ZANNOTATIONDELETED') ? 'WHERE COALESCE(ZANNOTATIONDELETED, 0) = 0' : ''}`).all();
  return rows.map((r) => {
    const book = titles.get(r.book);
    const one = entry('apple-books', { title: book?.title, author: book?.author, quote: r.quote, note: r.note, date: Number.isFinite(r.at) ? dayOf(APPLE_EPOCH + r.at * 1000) : null });
    return one && !one.bookTitle && r.book ? { ...one, bookRef: `apple:${r.book}` } : one;
  }).filter(Boolean);
}

export function readAppleLibrary(db) {
  const has = columns(db, 'ZBKLIBRARYASSET');
  const col = (name) => (has.has(name) ? name : 'NULL');
  return new Map(db.prepare(`SELECT ${col('ZASSETID')} AS id, ${col('ZTITLE')} AS title, ${col('ZAUTHOR')} AS author FROM ZBKLIBRARYASSET`).all()
    .filter((r) => r.id && r.title).map((r) => [r.id, { title: String(r.title), author: String(r.author || '') }]));
}
