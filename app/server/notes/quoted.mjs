// Where in your books the quotations of a note stand. A quotation is found when all of its letters stand there one after
// the other; marks, spaces and accents do not count, since a note seldom has them as the book does. Nothing is guessed:
// what is not in a book is not answered, and nothing is written.
import fsp from 'node:fs/promises';
import { isDrawing } from '../../ui/js/mind/drawing-read.js';
import { bare, bareWithPlaces } from '../bare.mjs';
import { getIndexCache, readChapterCached } from '../connections/passages.mjs';
import { safeResolve } from '../fs-atomic.mjs';
import { withArchiveIndex } from '../index-db.mjs';
import { ensureNoteIndexReady, notesRootDir } from './index-db.mjs';
import { parseFrontMatter } from './markdown.mjs';
import { decodeStrictUtf8 } from './obsidian-scan.mjs';

const MOST = 40, // quotations of a note that are looked for
  PHRASE = 8, // words of one that the index is asked for
  CHAPTERS = 12, // that have them
  AFTER = 130; // letters of the book on either side

/** What of a line of Markdown is read: without the signs, the remarks, and where a link leads. */
const read = (s) =>
  s
    .replace(/%%[\s\S]*?%%|<!--[\s\S]*?-->|\[\^[^\]\s]+\]|<\/?[a-z][^<>]*>/gi, ' ')
    .replace(/!?\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, '$1')
    .replace(/!?\[([^\]]*)\]\([^()\s]*(?:\([^()\s]*\)[^()\s]*)*\)/g, '$1')
    .replace(/(?:^|\s)\^[\w-]+\s*$/gm, '')
    .replace(/\*|==|~~|`|\\(?=\p{P})/gu, '');
const words = (s) => s.match(/[\p{L}\p{N}][\p{L}\p{N}\p{M}]*/gu) || [];

/** The quotations of a note: [{ at, end, text }], those set apart by > and those in marks in a line that are long enough. */
export function quotationsOf(content) {
  const out = [];
  let group = null,
    fence = null,
    at = parseFrontMatter(content).bodyOffset;
  const done = () => {
    if (group && words(read(group.text)).length >= 5) out.push(group);
    group = null;
  };
  for (const line of content.slice(at).split('\n')) {
    const start = at;
    at += line.length + 1;
    const sign = /^(?: {0,3}> ?)+/.exec(line)?.[0] || '',
      rest = line.slice(sign.length),
      ticks = /^\s*(`{3,}|~{3,})/.exec(rest)?.[1];
    if (fence ? ticks?.startsWith(fence) : ticks) fence = fence ? null : ticks;
    if (fence || ticks || !rest.trim() || !sign) done();
    if (fence || ticks || !rest.trim()) continue;
    if (sign) {
      if (/^\s*\[![^\]\n]+\]/.test(rest)) done(); // the title of a box
      else if (group) (group.text += '\n' + rest), (group.end = start + line.trimEnd().length);
      else group = { at: start + sign.length + rest.length - rest.trimStart().length, apart: true, end: start + line.trimEnd().length, text: rest };
      continue;
    }
    for (const m of line.matchAll(/“([^“”]{30,})”|„([^„“]{30,})“|«([^«»]{30,})»|(?<![\p{L}\p{N}.,;!?…])"(?=\S)([^"]{30,})"(?![\p{L}\p{N}])/gu)) {
      const text = m[1] || m[2] || m[3] || m[4];
      if (words(read(text)).length >= 8) out.push({ at: start + m.index + 1, end: start + m.index + 1 + text.length, text });
    }
  }
  done();
  return out.slice(0, MOST);
}

/** What may be a quotation's words in the book: all of it, without who said it, or the longest piece of one with gaps. */
function piecesOf(text) {
  const whole = read(text).trim(),
    said = whole.replace(/\s*(?:[—–]|--?|\()\s*[^—–\n]{2,90}$/, ''),
    lines = whole.split('\n'),
    above = lines.length > 1 ? lines.slice(0, -1).join('\n') : '',
    all = [whole, said, above],
    between = all.flatMap((s) => {
      const gaps = s.split(/\s*(?:\[?\s*(?:…|\.\s?\.\s?\.)\s*\]?)\s*/);
      return gaps.length > 1 ? gaps.sort((a, b) => b.length - a.length)[0] : [];
    });
  return [...new Set([...all, ...between])].filter((s) => words(s).length >= 5);
}

/** The letters of a text alone, and where each stands in it. */
function lettersOf(text) {
  const { text: s, at, end } = bareWithPlaces(text),
    out = { s: '', at: [], end: [] };
  for (let i = 0; i < s.length; i++) if (/[\p{L}\p{N}]/u.test(s[i])) (out.s += s[i]), out.at.push(at[i]), out.end.push(end[i]);
  return out;
}
/** A chapter's letters in one row, with the paragraph each is from. */
function rowOf(chapter) {
  if (chapter.row) return chapter.row;
  const row = { s: '', from: [] };
  chapter.blocks.forEach((b, i) => {
    const l = (b.letters = lettersOf(b.text));
    row.from.push(row.s.length);
    row.s += l.s;
    b.i = i;
  });
  return (chapter.row = row);
}

/** Where the letters from n to z of that row stand: in which paragraphs, and between which places in them. */
function placed(row, chapter, n, z) {
  const in_ = (k) => chapter.blocks[row.from.findLastIndex((from) => from <= k)],
    [a, b] = [in_(n), in_(z)];
  return { a, b, block: a.id, start: a.letters.at[n - row.from[a.i]], stop: b.letters.end[z - row.from[b.i]], ...(a !== b && { to: b.id }) };
}

/** The marks around a whole speech are no words. */
const WORDS = /[\p{L}\p{N}]/u;
/** The words of a paragraph that stand before or after a place in it, cut at a word. */
const after = (s) => {
  const t = s.replace(/^[^\p{L}\p{N}“„«"‘(]+/u, '').trimEnd();
  if (!WORDS.test(t)) return '';
  if (t.length <= AFTER) return t;
  const full = /^[\s\S]{40,130}?[.!?;](?=["”’]?\s)["”’]?/u.exec(t);
  return full ? full[0] : t.slice(0, AFTER).replace(/[\s,;:]+\S*$/, '') + '…';
};
const before = (s) => {
  const t = s.trim().replace(/(?:^|\s+)[“„«"‘‚(]+$/u, ''); // the mark that opens what you quote is not left hanging; one that closes stands at its word
  if (!WORDS.test(t)) return '';
  if (t.length <= AFTER) return t;
  return '…' + t.slice(-AFTER).replace(/^\S*\s+/, '');
};

/** line: how the quotation begins in the note; begins: its first letters, as they are compared.
    → { passages: [{ at, end, line, begins, workId, title, author, textId, chapter, block, start, stop, to?, before, after }] } in the note's order. */
export async function getQuotedPassages(archiveDir, path) {
  const passages = [];
  let bytes;
  try {
    bytes = await fsp.readFile(safeResolve(notesRootDir(archiveDir), path));
  } catch {
    return { passages };
  }
  const { ok, text: content } = decodeStrictUtf8(bytes);
  const all = ok ? quotationsOf(content) : [];
  if (!all.length) return { passages };
  return withArchiveIndex(archiveDir, async (idx) => {
    const cache = getIndexCache(idx),
      ask = idx.db.prepare('SELECT rowid AS id FROM search_fts WHERE search_fts MATCH ? LIMIT 200'), // your notes have them too
      books = (phrase) => ask.all(`content : "${phrase}"`).map(({ id }) => cache.docs.get(id)).filter((d) => d?.kind === 'book').slice(0, CHAPTERS),
      note = lettersOf(content.slice(0, 200000)).s;
    /** Of several books that have it, the one the note speaks of. */
    const meant = (work) => [work.short, work.author.split(/[\s,]+/).pop()].filter((s) => lettersOf(s).s.length > 3 && note.includes(lettersOf(s).s)).length;
    async function find(piece) {
      const list = words(bare(piece.normalize('NFC'))), // as the index has them
        want = lettersOf(piece).s,
        tried = [list.slice(0, PHRASE), list.slice(-PHRASE)],
        found = [];
      if (want.length < 18) return null;
      for (const some of list.length > PHRASE ? tried : tried.slice(0, 1)) {
        for (const doc of books(some.join(' '))) {
          const text = cache.textsById.get(doc.text_id),
            chapter = text && (await readChapterCached(archiveDir, cache, text));
          if (!chapter) continue;
          const row = rowOf(chapter),
            n = row.s.indexOf(want);
          if (n >= 0) found.push({ text, chapter, row, n, z: n + want.length - 1, want });
        }
        if (found.length) break;
      }
      return found.sort((a, b) => meant(cache.worksById.get(b.text.workId)) - meant(cache.worksById.get(a.text.workId)))[0] || null;
    }
    for (const q of all) {
      let hit = null;
      for (const piece of piecesOf(q.text)) if ((hit = await find(piece))) break;
      if (!hit) continue;
      const { text, chapter, row, n, z, want } = hit,
        { a, b, ...at } = placed(row, chapter, n, z),
        work = cache.worksById.get(text.workId);
      passages.push({
        at: q.at, end: q.end, ...(q.apart && { apart: true }), line: content.slice(q.at, q.end).split('\n')[0].trim(), begins: want.slice(0, 48), workId: text.workId, title: work.short, author: work.author, textId: text.id, chapter: text.title,
        ...at, before: before(a.text.slice(0, at.start)), after: after(b.text.slice(at.stop)),
      });
    }
    return { passages };
  });
}

const quotes = new Map(); // archive → note → { was, pieces }: the letters of its quotations, read once for each writing of it
/** The other way round: which of your notes quote a chapter, and where. In the order of the chapter.
    → { quotations: [{ block, start, stop, to?, notes: [{ path, title }] }] } */
export async function getQuotingNotes(archiveDir, textId) {
  const { db } = await ensureNoteIndexReady(archiveDir),
    files = db.prepare("SELECT path, title, mtime_ms, size FROM files WHERE kind IN ('markdown', 'text') ORDER BY path").all(),
    known = quotes.get(archiveDir) || new Map(),
    now = new Map(),
    root = notesRootDir(archiveDir);
  // The note index keeps the original beside the searchable form whenever
  // they differ. Use it only if the entire original can be accounted for.
  const original = db.prepare(`SELECT coalesce(said, body) AS text FROM notes_fts
    WHERE rowid = (SELECT fts_rowid FROM fts_map WHERE path = ?) AND path = ?`);
  async function look(f) {
    const was = f.mtime_ms + ' ' + f.size;
    let it = known.get(f.path);
    if (it?.was !== was) {
      let text = original.get(f.path, f.path)?.text;
      if (text == null || text.includes('\ufffd') || Buffer.byteLength(text) !== f.size || isDrawing(text)) {
        const decoded = await fsp.readFile(safeResolve(root, f.path)).then(decodeStrictUtf8, () => ({}));
        if (decoded.ok === undefined) return now.set(f.path, { pieces: [] }); // try again next time
        text = decoded.ok ? decoded.text : '';
      }
      // No block quote or opening mark anywhere, even before parsing.
      it = { was, pieces: /[>“„«"]/.test(text) ? quotationsOf(text).map((q) => piecesOf(q.text).map((p) => lettersOf(p).s).filter((s) => s.length >= 18)) : [] };
    }
    now.set(f.path, it);
  }
  let turn = performance.now();
  for (let i = 0; i < files.length; i += 32) {
    await Promise.all(files.slice(i, i + 32).map(look));
    if (performance.now() - turn >= 8) {
      await new Promise(resolve => setImmediate(resolve));
      turn = performance.now();
    }
  }
  quotes.set(archiveDir, now);
  if (!files.some((f) => now.get(f.path).pieces.length)) return { quotations: [] };
  return withArchiveIndex(archiveDir, async (idx) => {
    const cache = getIndexCache(idx),
      text = cache.textsById.get(textId),
      chapter = text && (await readChapterCached(archiveDir, cache, text));
    if (!chapter) return { quotations: [] };
    const row = rowOf(chapter),
      found = new Map(),
      begins = new Set(); // every twelve letters of the chapter: most quotations are from elsewhere, and need no longer look
    for (let i = 0; i + 12 <= row.s.length; i++) begins.add(row.s.slice(i, i + 12));
    for (const f of files)
      for (const pieces of now.get(f.path).pieces) {
        const s = pieces.find((p) => begins.has(p.slice(0, 12)) && row.s.includes(p));
        if (!s) continue;
        const n = row.s.indexOf(s),
          long = s.length,
          at = placed(row, chapter, n, n + s.length - 1),
          key = at.block + ' ' + at.start,
          had = found.get(key),
          one = had && had.long >= long ? had : { n, long, ...at, notes: had?.notes || [] }; // as far as the longest of them goes
        if (!one.notes.some((x) => x.path === f.path)) one.notes.push({ path: f.path, title: f.title });
        found.set(key, one);
      }
    return { quotations: [...found.values()].sort((a, b) => a.n - b.n).map(({ n, long, a, b, ...q }) => q) };
  });
}
