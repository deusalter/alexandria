// What an archive holds, as passages that can be found and shown: book paragraphs, Reader notes, memories
// and linked notes, and for who asks for them the drafts in Studio. Rows of the full-text index in, passages
// out, and a passage with a quote as an item.
//
// - Every quote is an exact slice of the source (`sourceText.slice(start, end) === quote`).
// - Privacy is the caller's: `privacyEntryFor` gives what `checkRefsPrivacy` needs to know.

import { blank, given } from '../../ui/desk/withheld.js';
import path from 'node:path';
import fsp from 'node:fs/promises';
import { safeResolve } from '../fs-atomic.mjs';
import { normalizeNotePath } from '../notes/privacy.mjs';
import { getLinkedNoteBodyOffset, parseLinkedNoteContent } from './linked-notes.mjs';
import { isBoilerplateBlock, isBoilerplateChapter, locateVerbatimQuote, normalizeText } from './text-utils.mjs';
import { passageBlocks } from '../passage-blocks.mjs';
import { isEditorialFootnote } from './units.mjs';

const CHAPTER_LRU_LIMIT = 256;
const NOTE_LRU_LIMIT = 512;
const MAX_MATCHES = 4_000;

const AGENT_TURN_IDS = new Set(['claude', 'codex', 'antigravity', 'claude-code']);
const HUMAN_TURN_OWNERS = new Set(['owner', 'you', 'human', 'me', 'self', 'user']);

export function lruGet(map, key) {
  if (!map.has(key)) return undefined;
  const val = map.get(key);
  map.delete(key);
  map.set(key, val);
  return val;
}

export function lruSet(map, key, val, limit) {
  if (map.has(key)) map.delete(key);
  map.set(key, val);
  if (map.size > limit) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
}

export function getIndexCache(idx) {
  const rev = idx.getRevision();
  const prev = idx._passagesCache;
  if (prev && prev.db === idx.db && prev.revision === rev) return prev;

  const worksById = new Map();
  for (const w of idx.db.prepare('SELECT id, title, short, author, year FROM works').all()) {
    if (worksById.has(w.id)) continue;
    worksById.set(w.id, {
      id: w.id,
      title: w.title,
      short: w.short || w.title,
      author: w.author || 'Unknown',
      year: typeof w.year === 'number' && Number.isFinite(w.year) ? w.year : null,
    });
  }
  const textsById = new Map();
  for (const t of idx.db.prepare('SELECT id, work_id, dir_name, file_name, title, short, form, author FROM texts ORDER BY dir_name ASC, seq ASC').all()) {
    if (textsById.has(t.id)) continue;
    textsById.set(t.id, {
      id: t.id,
      workId: t.work_id,
      dirName: t.dir_name,
      fileName: t.file_name,
      title: t.title,
      short: t.short || t.title,
      form: t.form || 'prose',
      author: t.author || '',
    });
  }
  // The guide is about the app: no passage of it is found for you or given to an agent. What you wrote in it is yours, and is.
  const guides = new Set(idx.db.prepare(`SELECT id FROM works WHERE instr(meta_json, '"guide":"') > 0`).all().map((w) => w.id));
  const docs = new Map();
  for (const d of idx.db.prepare("SELECT doc_id, ref_key, kind, entity_id, work_id, text_id FROM search_docs WHERE kind IN ('book', 'note', 'memory', 'note-doc')").all()) {
    if (d.kind !== 'book' || (d.text_id && !guides.has(d.work_id))) docs.set(d.doc_id, d);
  }
  // Apart from the rest, so that nothing reads a draft without having asked for drafts.
  const drafts = new Map(idx.db.prepare("SELECT doc_id, ref_key, kind, entity_id, work_id, text_id FROM search_docs WHERE kind = 'manuscript' AND text_id IS NOT NULL").all().map((d) => [d.doc_id, d]));
  const cache = {
    db: idx.db,
    revision: rev,
    worksById,
    textsById,
    docs,
    drafts,
    chapterLru: new Map(),
    noteLru: new Map(),
  };
  idx._passagesCache = cache;
  return cache;
}

function ftsTermFor(word, stem) {
  const cleanWord = normalizeText(word).replace(/[^a-z0-9]/g, '');
  if (cleanWord.length < 3) return null;
  const cleanStem = normalizeText(stem).replace(/[^a-z0-9]/g, '');
  if (cleanStem.length >= 5 && cleanWord.startsWith(cleanStem)) return `"${cleanStem}"*`;
  return `"${cleanWord}"`;
}

export function ftsAnyOf(tok, max = 28) {
  const terms = new Set();
  for (let i = 0; i < tok.tokens.length && terms.size < max; i++) {
    const t = ftsTermFor(tok.tokens[i], tok.stems[i]);
    if (t) terms.add(t);
  }
  return [...terms].join(' OR ');
}

export const isBookDoc = (d) => d.kind === 'book';
export const isDraftDoc = (d) => d.kind === 'manuscript';
export const isOwnDoc = (d) => !isBookDoc(d) && !isDraftDoc(d);

/** Every readable document that matches, best first. The join is done here: the table's rows hold whole chapters. */
export function searchDocs(idx, cache, matchExpr, { drafts = false } = {}) {
  if (!matchExpr) return [];
  try {
    return idx.db
      .prepare(
        `SELECT rowid AS id FROM search_fts WHERE search_fts MATCH ?
         ORDER BY bm25(search_fts, 1.0, 0.5, 1.0) ASC, rowid ASC LIMIT ?`
      )
      .all(matchExpr, MAX_MATCHES)
      .map((r) => cache.docs.get(r.id) || (drafts && cache.drafts.get(r.id)))
      .filter(Boolean);
  } catch {
    return [];
  }
}

export const firstOf = (rows, test, max) => {
  const out = [];
  for (const r of rows) {
    if (test(r) && out.push(r) >= max) break;
  }
  return out;
};

function blockPlainText(b) {
  if (!b || typeof b !== 'object') return '';
  if (Array.isArray(b.lines) && b.lines.length > 0) {
    return b.lines.map((l) => (typeof l === 'string' ? l : String(l?.text || ''))).join('\n');
  }
  return typeof b.text === 'string' ? b.text : '';
}

export async function readChapterCached(archiveDir, cache, textMeta) {
  const cached = lruGet(cache.chapterLru, textMeta.id);
  if (cached !== undefined) return cached;
  const filePath = path.join(archiveDir, 'books', textMeta.dirName, 'text', textMeta.fileName);
  try {
    const ch = JSON.parse(await fsp.readFile(filePath, 'utf8'));
    const rawBlocks = Array.isArray(ch?.blocks) ? ch.blocks : [];
    const blocks = rawBlocks.map((b, bi) => {
      const n = typeof b?.n === 'number' && Number.isFinite(b.n) ? b.n : bi + 1;
      const id = typeof b?.id === 'string' && b.id ? b.id : `${textMeta.id}:${n}`;
      return {
        id,
        kind: b?.kind || 'p',
        type: b?.type || 'para',
        text: blockPlainText(b),
      };
    });
    const rawFns = Array.isArray(ch?.footnotes) ? ch.footnotes : [];
    const footnotes = rawFns.map((fn, fi) => {
      const id = typeof fn?.id === 'string' && fn.id ? fn.id : `${textMeta.id}:fn${fi + 1}`;
      const text = Array.isArray(fn?.paragraphs)
        ? fn.paragraphs.join('\n\n')
        : (typeof fn?.text === 'string' ? fn.text : '');
      return { id, mark: fn?.mark || String(fi + 1), text };
    });
    const parsed = {
      id: textMeta.id,
      title: textMeta.title,
      short: textMeta.short,
      form: textMeta.form,
      words: typeof ch?.words === 'number' ? ch.words : undefined,
      blocks,
      footnotes,
    };
    lruSet(cache.chapterLru, textMeta.id, parsed, CHAPTER_LRU_LIMIT);
    return parsed;
  } catch {
    lruSet(cache.chapterLru, textMeta.id, null, CHAPTER_LRU_LIMIT);
    return null;
  }
}

async function readLinkedNoteCached(archiveDir, cache, relPath) {
  const key = relPath.toLowerCase();
  const cached = lruGet(cache.noteLru, key);
  if (cached !== undefined) return cached;
  try {
    const normRel = normalizeNotePath(relPath);
    const abs = safeResolve(archiveDir, 'memory', 'notes', normRel);
    const st = await fsp.stat(abs);
    if (!st.isFile() || st.size > 4 * 1024 * 1024) {
      lruSet(cache.noteLru, key, null, NOTE_LRU_LIMIT);
      return null;
    }
    const raw = await fsp.readFile(abs, 'utf8');
    const parsed = parseLinkedNoteContent(raw, normRel, {
      mtimeMs: st.mtimeMs,
      maxParas: 48,
      minWords: 6,
    });
    const result = { ...parsed, raw, relPath: normRel };
    lruSet(cache.noteLru, key, result, NOTE_LRU_LIMIT);
    return result;
  } catch {
    lruSet(cache.noteLru, key, null, NOTE_LRU_LIMIT);
    return null;
  }
}

function buildOpenRouteForCandidate(item) {
  if (item.kind === 'book') {
    return item.textId ? `#reader/${item.textId}${item.blockId ? `?at=${item.blockId}` : ''}` : '#library';
  }
  if (item.kind === 'note') {
    if (item.textId) return `#reader/${item.textId}?at=${item.ref}`;
    return item.workId ? `#human-memory/notes/${item.workId}` : '#human-memory/notes';
  }
  if (item.kind === 'linked-note') {
    const encoded = String(item.relPath || '').split('/').map(encodeURIComponent).join('/');
    return `#human-memory/n/${encoded}`;
  }
  if (item.kind === 'memory') {
    return `#human-memory/${item.ref}`;
  }
  return '#library';
}

/** Every readable passage in the given index rows: book paragraphs, Reader notes, memories, linked notes, drafts. */
export async function loadPassages(archiveDir, idx, cache, docRows, maybeYield) {
  const chapters = await Promise.all(docRows.filter((r) => r.kind === 'book').map(async (r) => {
    const tMeta = cache.textsById.get(r.text_id);
    const ch = tMeta ? await readChapterCached(archiveDir, cache, tMeta) : null;
    return ch ? { tMeta, ch } : null;
  }));
  const linked = await Promise.all(docRows
    .filter((r) => r.kind === 'note-doc' && String(r.entity_id).startsWith('note:'))
    .map((r) => readLinkedNoteCached(archiveDir, cache, r.entity_id.slice('note:'.length))));

  const out = [];
  for (const entry of chapters) {
    if (!entry) continue;
    await maybeYield();
    const { tMeta, ch } = entry;
    if (!ch.passages) {
      const work = cache.worksById.get(tMeta.workId);
      const author = work?.author || tMeta.author || 'Unknown';
      const place = tMeta.short || tMeta.title || '';
      const base = {
        kind: 'book',
        provenance: 'book',
        workId: tMeta.workId,
        textId: tMeta.id,
        title: work?.short || work?.title || tMeta.workId,
        author,
        year: work?.year ?? null,
        charOffset: 0,
      };
      ch.passages = [];
      if (!isBoilerplateChapter(ch, author)) {
        for (const b of ch.blocks) {
          if (!b.text || isBoilerplateBlock(b.text, { kind: b.kind || 'p', isHuman: false })) continue;
          ch.passages.push({ ...base, ref: b.id, blockId: b.id, blockType: 'block', place, text: b.text, rawText: b.text });
        }
        for (const fn of ch.footnotes) {
          if (!fn.text || isBoilerplateBlock(fn.text, { kind: 'p', isHuman: false }) || isEditorialFootnote(fn.text, author)) continue;
          ch.passages.push({ ...base, ref: fn.id, blockId: fn.id, blockType: 'footnote', place: `${place} (note ${fn.mark})`.trim(), text: fn.text, rawText: fn.text });
        }
      }
    }
    for (const p of ch.passages) out.push(p);
  }

  for (const parsed of linked) {
    if (!parsed) continue;
    parsed.passages ??= (Array.isArray(parsed.paras) ? parsed.paras : []).filter((p) => p.text).map((p) => ({
      ref: `note:${parsed.relPath}`,
      kind: 'linked-note',
      blockType: 'linked-note',
      provenance: 'human',
      workId: `note-doc:${parsed.relPath.toLowerCase()}`,
      title: given(parsed.title) || path.posix.basename(parsed.relPath),
      author: 'You',
      year: parsed.year ?? null,
      date: parsed.year ? `${parsed.year}-01-01` : null,
      place: parsed.folder || 'Notes',
      relPath: parsed.relPath,
      folder: parsed.folder,
      text: p.text,
      rawText: parsed.raw,
      charOffset: p.start,
    }));
    for (const p of parsed.passages) out.push(p);
  }

  for (const r of docRows) {
    if (r.kind === 'note') out.push(...readerNotePassages(idx, cache, r));
    else if (r.kind === 'memory') out.push(...memoryPassages(idx, r));
    else if (isDraftDoc(r)) out.push(...draftPassages(idx, r));
  }
  return out;
}

const yearOf = (date) => (typeof date === 'string' ? (parseInt(date.slice(0, 4), 10) || null) : null);

// Only what the person wrote themselves: a bare highlight is the book's text, not theirs.
function readerNotePassages(idx, cache, row) {
  let a = null;
  const loc = /^note-row:(.*):(\d+)$/.exec(String(row.ref_key || ''));
  const columns = "SELECT id, work_id, text_id, target, date, note, json_extract(data_json, '$.further') AS parts, json_extract(data_json, '$.unplacedBlocks') AS unplaced FROM annotations";
  if (loc) a = idx.db.prepare(`${columns} WHERE file_name = ? AND seq = ? LIMIT 1`).get(loc[1], Number(loc[2]));
  if (!a) a = idx.db.prepare(`${columns} WHERE id = ? LIMIT 1`).get(row.entity_id);
  if (a?.unplaced) return [];
  const rawText = typeof a?.note === 'string' ? a.note : '', open = blank(rawText), text = open.trim();
  if (!text || isBoilerplateBlock(text, { isHuman: true })) return [];
  const work = cache.worksById.get(a.work_id);
  return [{
    ref: a.id || row.entity_id,
    kind: 'note',
    blockType: 'annotation',
    provenance: 'human',
    workId: `notes:${a.work_id || 'archive'}`,
    sourceWorkId: a.work_id || null,
    targetRef: a.target || null,
    ...(a.parts && { targetRefs: passageBlocks({ target: a.target, further: JSON.parse(a.parts) }) }),
    textId: a.text_id || null,
    blockId: a.target || null,
    title: work ? `Your note on ${work.short}` : 'Your note',
    author: 'You',
    year: yearOf(a.date),
    date: a.date || null,
    place: work ? work.short : 'Notes',
    text,
    rawText,
    charOffset: open.length - open.trimStart().length,
  }];
}

// What stands in a draft and is not the writer's own prose: comments (Studio marks a quotation with one, and
// some are notes to oneself), quoted blocks, code, headings, pictures, footnotes, and a quotation with its source.
const NOT_YOUR_PROSE = [
  /<!--[\s\S]*?(?:-->|$)/g,
  /%%[\s\S]*?(?:%%|$)/g,
  /(?:^|\n)[ \t]*(```|~~~)[\s\S]*?(?:\n[ \t]*\1[^\n]*|$)/g,
  /(?:^|\n)[ \t]*>[\s\S]*?(?=\n[ \t]*\r?\n|$)/g,
  /(?:^|\n)[ \t]*(?:#{1,6}[ \t]|!\[)[^\n]*/g,
  /(?:^|\n)[ \t]*\[\^[^\]\n]{1,80}\]:[\s\S]*?(?=\n[ \t]*\r?\n|$)/g,
  /(?:“[^”\n]{1,2000}”|"[^"\n]{1,2000}")\s*(?:\[[^[\]\n]{0,300}@[^[\]\n]{0,300}\]|(?=<!--\s*ax-quote))/g,
];

/** The paragraphs of a chapter as it was last saved, each without the words that are somebody else's: of one
    that is cut by them, the longest piece. A passage is always an exact slice of the chapter. */
function draftPassages(idx, row) {
  const at = /^ms-ch:(.*):(\d+)$/.exec(String(row.ref_key || ''));
  const rec = at && idx.db.prepare('SELECT manuscript_id, title, last_edited, data_json FROM manuscript_chapters WHERE dir_name = ? AND seq = ?').get(at[1], Number(at[2]));
  let paras = [];
  try { paras = JSON.parse(rec.data_json).text; } catch { return []; }
  if (!Array.isArray(paras) || !paras.length) return [];
  const rawText = paras.join('\n\n');
  const cuts = NOT_YOUR_PROSE.flatMap((re) => [...rawText.matchAll(re)].map((m) => [m.index, m.index + m[0].length])).sort((a, b) => a[0] - b[0]);
  const draft = idx.db.prepare('SELECT title FROM manuscripts WHERE dir_name = ?').get(at[1]);
  const base = {
    ref: row.entity_id,
    kind: 'draft',
    blockType: 'chapter',
    provenance: 'human',
    workId: rec.manuscript_id,
    manuscriptId: rec.manuscript_id,
    textId: row.entity_id,
    title: given(draft?.title) || given(rec.title),
    author: 'You',
    year: yearOf(rec.last_edited),
    date: rec.last_edited || null,
    place: given(rec.title),
    rawText,
  };
  const out = [];
  let from = 0;
  for (const para of paras) {
    const end = from + para.length;
    let best = [from, from];
    const piece = (a, b) => { if (b - a > best[1] - best[0]) best = [a, b]; };
    let cursor = from;
    for (const [a, b] of cuts) {
      if (b <= cursor || a >= end) continue;
      piece(cursor, a);
      cursor = b;
    }
    piece(cursor, end);
    const slice = rawText.slice(...best);
    const text = slice.trim();
    if (text && !isBoilerplateBlock(text, { isHuman: true })) out.push({ ...base, text, charOffset: best[0] + slice.length - slice.trimStart().length });
    from = end + 2;
  }
  return out;
}

// Letters keep their writer's name, and what an agent said in a conversation is left out.
function memoryPassages(idx, row) {
  const columns = 'SELECT id, data_json FROM memories';
  let rec = null;
  if (String(row.ref_key || '').startsWith('mem-file:')) {
    rec = idx.db.prepare(`${columns} WHERE rel_path = ? LIMIT 1`).get(row.ref_key.slice('mem-file:'.length));
  }
  if (!rec) rec = idx.db.prepare(`${columns} WHERE id = ? LIMIT 1`).get(row.entity_id);
  if (!rec) return [];
  let m;
  try { m = JSON.parse(rec.data_json); } catch { return []; }

  const fromOther = m.voice === 'correspondent';
  const other = m.with || 'Correspondent';
  const segments = (Array.isArray(m.text) ? m.text : []).map((p) => ({ raw: String(p || ''), by: fromOther ? other : 'You' }));
  for (const t of Array.isArray(m.turns) ? m.turns : []) {
    const who = String(t?.who || '').trim();
    const low = who.toLowerCase();
    const by = AGENT_TURN_IDS.has(low) ? null
      : HUMAN_TURN_OWNERS.has(low) ? 'You'
        : who || (fromOther ? other : 'You');
    segments.push({ raw: String(t?.text || ''), by });
  }

  const rawText = segments.map((s) => s.raw).join('\n\n'), open = blank(rawText), title = given(m.title);
  const out = [];
  let cursor = 0;
  for (const seg of segments) {
    const offset = cursor;
    cursor += seg.raw.length + 2;
    const its = open.slice(offset, offset + seg.raw.length), text = its.trim();
    if (!seg.by || !text || isBoilerplateBlock(text, { isHuman: true })) continue;
    const mine = seg.by === 'You';
    out.push({
      ref: rec.id,
      kind: 'memory',
      blockType: 'memory',
      provenance: mine ? 'human' : 'correspondent',
      workId: `memory:${rec.id}`,
      textId: rec.id,
      title: mine ? (title || 'Your memory') : (title ? `${seg.by}: ${title}` : `Letter from ${seg.by}`),
      author: seg.by,
      year: yearOf(m.date),
      date: m.date || null,
      place: m.date || 'Your memory',
      text,
      rawText,
      charOffset: offset + its.length - its.trimStart().length,
    });
  }
  return out;
}

/** The passage as the person will see it, or null if the quote isn't exactly what the source says. */
export function toItem(passage, quote, relation, extra = {}) {
  const hit = locateVerbatimQuote(passage.text, quote, { wholeWords: true });
  if (!hit) return null;
  let start = passage.charOffset + hit.start;
  let end = passage.charOffset + hit.end;
  if (passage.rawText.slice(start, end) !== hit.quote) {
    // A linked note's paragraph can have had a comment cut out of it: find the words in the file itself.
    const from = passage.kind === 'linked-note' ? getLinkedNoteBodyOffset(passage.rawText, passage.relPath || '') : 0;
    const again = locateVerbatimQuote(passage.rawText.slice(from), hit.quote, { wholeWords: true });
    if (!again) return null;
    start = from + again.start;
    end = from + again.end;
  }
  return {
    ref: passage.ref,
    kind: passage.kind,
    provenance: passage.provenance,
    quote: passage.rawText.slice(start, end),
    start,
    end,
    title: passage.title,
    author: passage.author,
    year: passage.year ?? null,
    place: passage.place || '',
    workId: passage.workId || null,
    textId: passage.textId || null,
    blockId: passage.blockId || null,
    ...(passage.relPath ? { relPath: passage.relPath } : {}),
    ...(passage.folder !== undefined ? { folder: passage.folder } : {}),
    open: buildOpenRouteForCandidate(passage),
    relation,
    judged: false,
    agent: null,
    ...extra,
  };
}

export const privacyEntryFor = (p) => ({
  ref: p.ref,
  type: p.blockType || p.kind,
  workId: p.workId || null,
  sourceWorkId: p.sourceWorkId || null,
  textId: p.textId || null,
  targetRef: p.targetRef || null,
  ...(p.targetRefs && { targetRefs: p.targetRefs }),
  ...(p.manuscriptId ? { manuscriptId: p.manuscriptId } : {}),
  workTitle: p.title || p.ref,
});
