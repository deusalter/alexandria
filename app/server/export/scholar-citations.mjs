/**
 * Shared Scholar CSL citation bridge for all manuscript exporters (Word, EPUB 3, Print PDF, Markdown).
 * Routes built-in styles and user-added `<archive>/scholar/styles/*.csl` files through `server/scholar`
 * so Studio and every exported file produce identical citation and bibliography wording.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { safeResolve } from '../fs-atomic.mjs';
import { pictureIn } from '../../ui/studio/picture.js';
import { parseAuthorField } from './markdown-ast.mjs';
import {
  orderClustersInReadingOrder,
  parseCitations,
  renderManuscriptCitationsSync,
} from '../scholar/citations.mjs';
import { createCslProcessor } from '../scholar/csl-engine.mjs';
import { getStyleXml } from '../scholar/styles.mjs';

export const CITE_TOKEN_OPEN = '\uE000AXCITE:';
export const CITE_TOKEN_CLOSE = '\uE001';

const STYLE_ALIASES = new Map([
  ['chicago-notes', 'chicago-note-bibliography'],
  ['chicago', 'chicago-note-bibliography'],
]);

export function normalizeCitationStyleId(requestedStyle, manuscriptStyle = '') {
  const raw =
    typeof requestedStyle === 'string' && requestedStyle.trim()
      ? requestedStyle.trim()
      : typeof manuscriptStyle === 'string' && manuscriptStyle.trim()
        ? manuscriptStyle.trim()
        : 'chicago-note-bibliography';
  return STYLE_ALIASES.get(raw.toLowerCase()) || raw;
}

/**
 * Heading for the bibliography / works list matching Scholar & Studio conventions:
 * - MLA -> "Works Cited"
 * - APA, Chicago author-date, or any other in-text style -> "References"
 * - Note styles (Chicago notes & bibliography, custom note CSL) -> "Bibliography"
 */
export function bibliographyHeadingForStyle(styleId, styleClass = 'note') {
  const low = String(styleId || '').toLowerCase();
  if (low === 'mla' || low.startsWith('mla-')) return 'Works Cited';
  if (low === 'apa' || low.startsWith('apa-') || low === 'chicago-author-date' || styleClass === 'in-text') {
    return 'References';
  }
  return 'Bibliography';
}

/**
 * Convert Scholar CSL structured runs (`[{ text, italic?, bold?, smallCaps?, superscript? }]`)
 * directly into export Markdown AST inline nodes without HTML round-tripping.
 */
export function cslRunsToInlines(runs, { trimTrailingPeriod = false } = {}) {
  const list = Array.isArray(runs) ? runs.map((r) => ({ ...r })) : [];
  if (trimTrailingPeriod && list.length > 0) {
    for (let i = list.length - 1; i >= 0; i--) {
      const t = String(list[i].text ?? '');
      if (!t) continue;
      if (t.endsWith('.')) {
        list[i].text = t.slice(0, -1);
      }
      break;
    }
  }

  const out = [];
  for (const run of list) {
    const text = String(run?.text ?? '');
    if (!text) continue;
    let node = { type: 'text', text };
    if (run.italic && run.bold) {
      node = { type: 'strongEm', children: [node] };
    } else if (run.italic) {
      node = { type: 'em', children: [node] };
    } else if (run.bold) {
      node = { type: 'strong', children: [node] };
    }
    if (run.smallCaps) {
      node = { type: 'smallCaps', children: [node] };
    }
    if (run.superscript) {
      node = { type: 'superscript', children: [node] };
    }
    out.push(node);
  }
  return out;
}

async function readJsonBomSafe(filePath) {
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    return JSON.parse(raw.replace(/^\uFEFF/, ''));
  } catch (err) {
    if (err && err.code === 'ENOENT') return null;
    throw err;
  }
}

function addSourceRecord(map, record, fallbackId = '', { overwrite = true } = {}) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) return;
  const id = String(record.id || record['citation-key'] || record.citationKey || record.key || fallbackId || '').trim();
  if (!id) return;
  const normalized = { ...record, id };
  if (overwrite || !map.has(id)) map.set(id, normalized);
  for (const alias of [record['citation-key'], record.citationKey, record.key]) {
    if (typeof alias === 'string' && alias.trim()) {
      const ck = alias.trim();
      if (overwrite || !map.has(ck)) map.set(ck, normalized);
    }
  }
  if (id.startsWith('w-') && id.length > 2) {
    const bare = id.slice(2);
    if (overwrite || !map.has(bare)) map.set(bare, normalized);
  }
}

export class CaseInsensitiveSourceMap extends Map {
  constructor(entries = null) {
    super();
    this._lower = new Map();
    this.__axCanonicalMap = true;
    if (entries) {
      for (const [k, v] of entries) this.set(k, v);
    }
  }

  set(key, value) {
    super.set(key, value);
    if (typeof key === 'string') this._lower.set(key.toLowerCase(), value);
    return this;
  }

  has(key) {
    if (super.has(key)) return true;
    return typeof key === 'string' && this._lower.has(key.toLowerCase());
  }

  get(key) {
    const exact = super.get(key);
    if (exact !== undefined) return exact;
    return typeof key === 'string' ? this._lower.get(key.toLowerCase()) : undefined;
  }

  delete(key) {
    if (typeof key === 'string') this._lower.delete(key.toLowerCase());
    return super.delete(key);
  }

  clear() {
    this._lower.clear();
    super.clear();
  }
}

function buildBookCslRecord(meta, fallbackWorkId) {
  const workId = String(meta.id || fallbackWorkId || '').trim();
  if (!workId) return null;
  const rec = {
    id: workId,
    type: 'book',
    title: String(meta.title || fallbackWorkId || workId),
  };
  if (String(meta.author || '').trim()) {
    rec.author = parseAuthorField(meta.author);
  }
  if (String(meta.translator || '').trim()) {
    rec.translator = parseAuthorField(meta.translator);
  }
  if (meta.year != null && Number.isFinite(Number(meta.year))) {
    rec.issued = { 'date-parts': [[Number(meta.year)]] };
  } else if (typeof meta.yearLabel === 'string' && meta.yearLabel.trim()) {
    const bc = /^(\d{1,4})\s*(?:BC|BCE)$/i.exec(meta.yearLabel.trim());
    rec.issued = bc ? { 'date-parts': [[-Number(bc[1])]] } : { raw: meta.yearLabel.trim() };
  }
  if (meta.publisher) rec.publisher = String(meta.publisher);
  if (meta.edition) rec.edition = String(meta.edition);
  return rec;
}

/**
 * Load shelf books (`<archive>/books/<id>/meta.json`) and legacy `<archive>/sources/*.json`
 * (single object, top-level array, or `{ items: [...] }`) into a case-insensitive map.
 * Used as fallback behind `<archive>/scholar/sources/` by both exports and Studio citations.
 */
export async function loadFallbackSourcesMap(archiveDir) {
  const map = new CaseInsensitiveSourceMap();
  if (!archiveDir) return map;

  // 1. Shelf books (lowest precedence)
  const booksDir = safeResolve(archiveDir, 'books');
  let bookEntries = [];
  try {
    bookEntries = await fs.readdir(booksDir, { withFileTypes: true });
  } catch {
    bookEntries = [];
  }
  for (const d of bookEntries) {
    if (!d.isDirectory()) continue;
    try {
      const meta = await readJsonBomSafe(safeResolve(booksDir, d.name, 'meta.json'));
      if (meta && typeof meta === 'object' && !Array.isArray(meta)) {
        const rec = buildBookCslRecord(meta, d.name);
        if (rec) addSourceRecord(map, rec, d.name, { overwrite: false });
      }
    } catch {
      // Ignore unreadable book metadata
    }
  }

  // 2. Legacy `<archive>/sources/*.json` (single object, array, or `{ items: [...] }`)
  const legacyDir = safeResolve(archiveDir, 'sources');
  let legacyEntries = [];
  try {
    legacyEntries = await fs.readdir(legacyDir, { withFileTypes: true });
  } catch {
    legacyEntries = [];
  }
  for (const d of legacyEntries) {
    if (!d.isFile() || !d.name.toLowerCase().endsWith('.json')) continue;
    try {
      const data = await readJsonBomSafe(safeResolve(legacyDir, d.name));
      if (Array.isArray(data)) {
        for (const item of data) addSourceRecord(map, item);
      } else if (data && typeof data === 'object') {
        if (Array.isArray(data.items)) {
          for (const item of data.items) addSourceRecord(map, item);
        } else {
          addSourceRecord(map, data, path.basename(d.name, '.json'));
        }
      }
    } catch {
      // Ignore malformed JSON source files
    }
  }

  return map;
}

/**
 * Load CSL-JSON sources from shelf books, legacy `<archive>/sources/`, `<archive>/scholar/sources/`,
 * plus any caller-supplied `extraSources` (Array or Map), with case-insensitive key fallback.
 */
export async function loadScholarSourcesMap(archiveDir, extraSources = null) {
  const map = await loadFallbackSourcesMap(archiveDir);
  if (archiveDir) {
    const dir = safeResolve(archiveDir, 'scholar', 'sources');
    let entries = [];
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      entries = [];
    }
    for (const d of entries) {
      if (!d.isFile() || !d.name.toLowerCase().endsWith('.json')) continue;
      try {
        const data = await readJsonBomSafe(safeResolve(dir, d.name));
        if (data && typeof data === 'object' && !Array.isArray(data)) {
          addSourceRecord(map, data, path.basename(d.name, '.json'));
        }
      } catch {
        // Ignore malformed JSON source files
      }
    }
  }

  if (extraSources instanceof Map) {
    for (const [k, v] of extraSources.entries()) {
      if (v && typeof v === 'object') {
        addSourceRecord(map, v, k);
        if (!map.has(k)) map.set(k, v);
      }
    }
  } else if (Array.isArray(extraSources)) {
    for (const rec of extraSources) addSourceRecord(map, rec);
  }

  return map;
}

/** Where the caption ends when the line at `pos` holds a picture: what follows it is the picture's own sign. */
function captionEnd(text, pos) {
  const from = text.lastIndexOf('\n', pos - 1) + 1, to = text.indexOf('\n', pos), line = text.slice(from, to < 0 ? text.length : to);
  const quoted = /^(?:\s*>)+\s?/.exec(line)?.[0].length || 0, picture = pictureIn(line.slice(quoted));
  return picture ? from + quoted + picture.b : Infinity;
}

// What a note mark goes after: a closing quote, then stops, with whatever closes behind them.
// The "!" that opens a picture is not one of them.
const NOTE_AFTER = /^(?:["'\u201D\u2019]+(?=$|[\s.,;:!?)\]\u2014\u2013\uE000]))?(?:(?:[.,;:?]|!(?!\[))+["'\u201D\u2019)\]]*)?/;

// In a note of yours a citation stands by itself at the start of the note or after a full stop, and after "See", a comma or
// a bracket it is part of what you say. After any other word of yours it is an aside, and takes brackets.
const ALONE = /(?:^[*_]*|[.!?\u2026]["'\u201D\u2019)\]*_]*)\s*$/;
const LED_TO = /(?:[,;:([\u2014\u2013]|--|(?<![\p{L}\p{N}])(?:see|also|cf\.?|compare|consult|e\.g\.|i\.e\.|viz\.|in|from|by|and|or|but|as|than|per|via|unlike|between|while|whereas|if|because|the|an|my|your|our|their|its|cites?|quotes?|quoting|citing|following))[*_]*\s*$/iu;
// "to" and "of" can also end what you say ("what the mind is made of"): they lead on after words that wait for a name.
const WAITS = /(?<![\p{L}\p{N}])(?:(?:according|thanks|owing|prior|similar|contrary|compared|introduction|preface|foreword|afterword|appendix|reply|response|answer|guide|companion) to|(?:the|an?|\p{L}+['\u2019]s) (?:\p{L}+ (?=\p{L}+(?:ing|ion|ment|sis|ism|ure|nce|ity|ter|iew|ary|ory) ))?\p{L}+ of)[*_]*\s*$/iu;
const SENT_TO = /(?:^|[.;:!?] )["'\u201C\u2018(*_]*(?:but )?(?:see|cf\.|compare|consult|read) [^.;:!?()[\]]*(?<!\p{L})(?:of|to|with|on|at|for|about|under|against|through|within)[*_]*\s*$/iu;
function inNote(before) {
  const said = before.split(/\n[ \t]*\n/).at(-1).split(/^[ \t]*\[\^[^\]\s]+\]:/m).at(-1).replace(/^[ \t]*(?:>[ \t]*)+/gm, '').split(/^[ \t]*(?:[-+*]|\d{1,3}[.)])[ \t]+/m).at(-1).replace(/\s+/g, ' ').trimStart();
  return LED_TO.test(said) || WAITS.test(said) || SENT_TO.test(said) ? 'led' : ALONE.test(said) ? 'alone' : 'aside';
}
// What stands between two citations side by side, and between two of which each is said by itself.
const BESIDE = /^[*_]*[ \t]*(;?)[ \t]*(?:\r?\n[ \t>]*)?[*_]*$/, EACH = /^[*_]*\s*(?:,|,?\s*(?:and|or|&))[\s>]*[*_]*$/i;
/** How each citation in a note of yours stands. One beside an aside stands in the same brackets ("(Ames, 1; ibid., 2)"). */
function standing(text, citations) {
  const how = new Map(); let last = null;
  for (const c of citations.filter((x) => x.inFootnote).sort((a, b) => a.start - b.start)) {
    const printed = (c.items || []).some((it) => !it.missing), before = last && how.get(last), between = last ? text.slice(last.end, c.start).replace(/<!--[\s\S]*?-->/g, '') : null;
    const me = { as: c.inText ? 'alone' : inNote(text.slice(0, c.start)), printed, opens: true, closes: true, joins: false };
    if (before && !last.inText && !c.inText) {
      const beside = BESIDE.exec(between);
      if (beside && before.as === 'aside') {
        me.as = 'aside';
        if (printed && before.printed && !/[*_]/.test(between)) { before.closes = false; me.opens = false; me.joins = !beside[1]; }
      } else if (beside && !beside[1]) me.as = 'alone';
      else if (before.as === 'aside' && EACH.test(between)) me.as = 'aside';
    }
    how.set(c, me); last = c;
  }
  return how;
}
// An address keeps its own brackets; one that only closes after it is not its own.
const ADDRESS = /((?:https?:\/\/|www\.|doi:\s?|\b10\.\d{4,}\/)(?:[^\s()]|\([^\s()]*\))+)/i;
function asAside(from, { opens, closes, joins }) {
  const runs = quoteEnds(from, '') || from, all = runs.map((x) => ({ ...x, text: String(x.text ?? '').split(ADDRESS).map((t, i) => (i % 2 ? t : t.replace(/\(/g, '[').replace(/\)/g, ']'))).join('') }));
  const last = all.findLast((x) => x.text); if (last && !SHORTENED.test(all.map((x) => x.text).join('').trimEnd())) last.text = last.text.replace(/\.$/, '');
  return [...(opens ? [{ text: '(' }] : joins ? [{ text: '; ' }] : []), ...all, ...(closes ? [{ text: ')' }] : [])];
}
/** The same words with `mark` for the full stop inside their last quotation marks (“On Tides.”), or null when they do not end so. */
function quoteEnds(runs, mark) {
  const all = runs.map((x) => ({ ...x, text: String(x.text ?? '') })); let quoted = false;
  for (const x of all.reverse()) {
    const [, words, marks] = /^([\s\S]*?)(["'\u201D\u2019]*)$/.exec(x.text); quoted ||= Boolean(marks);
    if (!words) continue;
    if (!quoted || !words.endsWith('.')) return null;
    x.text = (mark === '.' ? words : (SHORTENED.test(words) ? words : words.slice(0, -1)) + mark) + marks; return all.reverse();
  }
  return null;
}

const GOES_ON = /^(?:[,;:!?\])\u201D\u2019"']|[ \t]*(?:\r?\n[ \t]*)?(?:[\u2014\u2013(]|--|[*_]*\p{Ll}))/u;
const SHORTENED = /(?:^|[^\p{L}])(?:ibid|id|al|n\.d|n\.p|etc|jr|sr|inc|ltd|co)\.$/iu;

/**
 * Splice private-use citation tokens (`\uE000AXCITE:<index>\uE001`) into a chapter's raw Markdown.
 * - For note styles in body text (`!inFootnote && !inText`), applies Pandoc-style note-mark
 *   placement: removes preceding space and moves the note mark after immediately following
 *   closing punctuation (e.g. `themselves [@plato, 275a].` -> `themselves.\uE000AXCITE:0\uE001`).
 * - For in-text styles (APA, MLA, author-date) and citations inside user footnotes, keeps the
 *   exact original position and surrounding space.
 * - Unresolved citations (where every key is missing) are left untouched as literal Markdown.
 */
function spliceChapterCitations(rawText, citations, { isNoteStyle }) {
  if (!citations.length) {
    return { splicedMarkdown: rawText, citationMap: new Map() };
  }

  const citationMap = new Map();
  let out = String(rawText || '');
  const how = isNoteStyle ? standing(out, citations) : new Map();

  // Process from end to start so UTF-16 offsets remain exact.
  const orderedDesc = [...citations].sort((a, b) => b.start - a.start);
  for (const c of orderedDesc) {
    const items = Array.isArray(c.items) ? c.items : [];
    const hasResolved = items.some((it) => !it.missing);
    if (!hasResolved) continue;

    const token = `${CITE_TOKEN_OPEN}${c.index}${CITE_TOKEN_CLOSE}`;
    const entry = {
      ...c,
      isNoteStyle,
      trimTrailingPeriod: false,
    };

    if (isNoteStyle && !c.inFootnote && !c.inText) {
      // Trim horizontal space immediately before `[...]`, and collapse a soft line break
      // (including matching blockquote `>` prefixes) onto the previous prose line so
      // `> Long words\n> [@plato, 3]` attaches the note mark directly without a space.
      let leftEnd = c.start;
      let joinedUp = false;
      let scan = leftEnd;
      while (scan > 0 && (out[scan - 1] === ' ' || out[scan - 1] === '\t')) {
        scan--;
      }
      const lineStart = scan > 0 ? out.lastIndexOf('\n', scan - 1) + 1 : 0;
      const linePrefix = out.slice(lineStart, c.start);
      const isLineStartOrQuotePrefix = /^[ \t]*(?:>[ \t]*)*$/.test(linePrefix);
      if (!isLineStartOrQuotePrefix) {
        leftEnd = scan;
      } else if (lineStart > 0) {
        const prevBreakEnd = out[lineStart - 1] === '\n' && out[lineStart - 2] === '\r' ? lineStart - 2 : lineStart - 1;
        const prevLineStart = out.lastIndexOf('\n', prevBreakEnd - 1) + 1;
        const prevLine = out.slice(prevLineStart, prevBreakEnd);
        const curQuotes = (linePrefix.match(/>/g) || []).length;
        const prevQuoteMatch = /^([ \t]*(?:>[ \t]*)*)(.*)$/.exec(prevLine);
        const prevQuotes = prevQuoteMatch ? (prevQuoteMatch[1].match(/>/g) || []).length : 0;
        const prevBody = prevQuoteMatch ? prevQuoteMatch[2] : '';
        if (
          prevQuotes === curQuotes &&
          prevBody.trim() &&
          !pictureIn(prevBody) &&
          !/^#{1,6}\s/.test(prevBody) &&
          !/^(`{3,}|~{3,})/.test(prevBody) &&
          !/^\s*(\*\s*\*\s*\*|-\s*-\s*-|_\s*_\s*_)\s*$/.test(prevBody) &&
          !/^\s*(=+|-+)\s*$/.test(prevBody) &&
          !/\\$|  $/.test(prevBody)
        ) {
          leftEnd = prevLineStart + prevLine.replace(/[ \t]+$/, '').length;
          joinedUp = true;
        }
      }

      // Move note mark after immediately following closing quotes and punctuation (looking past any
      // inline HTML comment such as `<!-- ax-quote ... -->` placed right after the citation).
      const after = out.slice(c.end);
      const commentPrefixMatch = /^((?:<!--[\s\S]*?-->)+)/.exec(after);
      const commentPrefix = commentPrefixMatch ? commentPrefixMatch[1] : '';
      const afterComments = after.slice(commentPrefix.length);
      const punctMatch = NOTE_AFTER.exec(afterComments);
      // In a picture's caption the mark stays inside it: the bracket after the caption is the picture's own.
      // A sentence already ended on the line above takes no second stop.
      const stays = joinedUp && /[.;:!?]["'\u201D\u2019)\]]*$/.test(out.slice(0, leftEnd));
      const punct = (stays ? '' : punctMatch[0]).slice(0, Math.max(0, captionEnd(out, c.start) - c.end - commentPrefix.length));
      out = out.slice(0, leftEnd) + punct + token + commentPrefix + afterComments.slice(punct.length);
    } else if (isNoteStyle && !c.inFootnote && c.inText) {
      // Narrative note citation (e.g. `@plato-phaedrus [275a]` -> `Plato¹`)
      const authorPrefix = String(c.label || '').replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹]+$/, '');
      const punct = NOTE_AFTER.exec(out.slice(c.end))[0];
      out = out.slice(0, c.start) + authorPrefix + punct + token + out.slice(c.end + punct.length);
    } else {
      // In-text style or citation inside a user footnote: keep exact position & space.
      // Trim a note style's trailing period when followed by punctuation or mid-sentence words.
      let before = out.slice(0, c.start), rest = out.slice(c.end);
      if (isNoteStyle && c.inFootnote) {
        const next = out.slice(c.end).replace(/^(?:<!--[\s\S]*?-->)+/, '');
        const shown = (c.runs || []).map((r) => r.text || '').join('').trimEnd();
        // Before a stop the citation's own always goes; before more of your sentence it stays on "Ibid." and its like.
        entry.trimTrailingPeriod = next.startsWith('.') || (GOES_ON.test(next) && !SHORTENED.test(shown));
        const me = how.get(c), stands = me.as;
        // A style that sets its stop inside the quotation marks takes your own stop or comma in with it.
        const yours = /^[.,](?![.,])/.test(next) ? next[0] : '', quoted = stands !== 'aside' && entry.trimTrailingPeriod && quoteEnds(c.runs || [], yours);
        if (quoted) { entry.runs = quoted; entry.trimTrailingPeriod = false; if (yours) rest = rest.replace(/^((?:<!--[\s\S]*?-->)*)[.,]/, '$1'); }
        if (stands !== 'alone' && /^Ibid\b/.test(shown)) entry.runs = entry.runs.map((x, i) => (i === c.runs.findIndex((y) => y.text) ? { ...x, text: x.text.replace(/^Ibid/, 'ibid') } : x));
        if (stands === 'aside') { entry.runs = asAside(entry.runs || [], me); entry.trimTrailingPeriod = false; }
        if (me.joins) before = before.replace(/(?:[ \t]|\r?\n[ \t>]*)+$/, '');
      }
      out = before + token + rest;
    }

    citationMap.set(c.index, entry);
  }

  return { splicedMarkdown: out, citationMap };
}

/**
 * Prepare all Scholar-formatted citations and the bibliography list for a manuscript across
 * all chapters, using built-in styles or any user-added `<archive>/scholar/styles/<id>.csl`.
 */
export async function prepareManuscriptCitations(archiveDir, ms, options = {}) {
  const requestedExplicit = typeof options.citationStyle === 'string' && options.citationStyle.trim().length > 0;
  const msDefaultStyle = normalizeCitationStyleId('', ms?.style);
  let styleId = normalizeCitationStyleId(options.citationStyle, ms?.style);
  let styleXml;
  const warnings = [];
  try {
    ({ xml: styleXml } = await getStyleXml(archiveDir, styleId));
  } catch (err) {
    const isManuscriptStyle = !requestedExplicit || styleId === msDefaultStyle;
    if (isManuscriptStyle && err?.statusCode === 404 && styleId !== 'chicago-note-bibliography') {
      warnings.push(
        `Citation style "${styleId}" could not be found; fell back to Chicago (notes & bibliography).`
      );
      styleId = 'chicago-note-bibliography';
      ({ xml: styleXml } = await getStyleXml(archiveDir, styleId));
    } else {
      throw err;
    }
  }
  const sources = await loadScholarSourcesMap(archiveDir, options.sources);

  const chaptersList = Array.isArray(ms?.chapters) ? ms.chapters : [];

  // Pass 1: collect all cited source IDs across the manuscript for consistent bibliography & disambiguation.
  const allManuscriptCitedIds = new Set();
  for (const ch of chaptersList) {
    const raw = String(ch.rawText || '');
    if (!raw) continue;
    const clusters = parseCitations(raw, { knownKeys: sources });
    for (const cl of clusters) {
      for (const it of cl.items) {
        const src = sources.get(it.key);
        if (src) allManuscriptCitedIds.add(src.id);
      }
    }
  }

  // Pass 2: render chapters sequentially carrying priorClusters for Ibid. / subsequent-note state,
  // while resetting note numbers to 1 at the start of each chapter, unless the notes are numbered through.
  const priorClusters = [];
  let notesBefore = 0;
  const chapterPlans = new Map();
  let styleMeta = null;
  let works = [];
  const missingSet = new Set();

  for (const ch of chaptersList) {
    const raw = String(ch.rawText || '');
    const rendered = renderManuscriptCitationsSync(raw, {
      sources,
      styleId,
      styleXml,
      firstNote: notesBefore + 1,
      notesBefore: options.notesThrough ? notesBefore : null,
      onlyKnown: true,
      priorClusters,
      allManuscriptCitedIds: allManuscriptCitedIds.size > 0 ? allManuscriptCitedIds : null,
    });
    if (!styleMeta) styleMeta = rendered.style;
    if (rendered.manuscriptBibliography?.length) {
      works = rendered.manuscriptBibliography;
    }
    for (const m of rendered.missing || []) missingSet.add(m);

    const { ordered, noteCount } = orderClustersInReadingOrder(raw, rendered.citations, { prints: (c) => c.items.some((it) => !it.missing) });
    for (const { cluster: c, inFootnote, unread, noteInChapter } of ordered) {
      if (!unread) priorClusters.push({ items: c.items, inText: c.inText, inFootnote, noteNumber: notesBefore + noteInChapter });
    }
    if (options.notesThrough) notesBefore += noteCount;

    const isNoteStyle = Boolean(rendered.style?.isNoteStyle);
    const { splicedMarkdown, citationMap } = spliceChapterCitations(raw, rendered.citations, {
      isNoteStyle,
    });
    chapterPlans.set(ch, {
      splicedMarkdown,
      citationMap,
      citations: rendered.citations,
      notes: rendered.notes,
    });
  }

  if (!styleMeta) {
    const proc = createCslProcessor({ styleXml, sources });
    styleMeta = proc.style;
  }
  if (!works.length && allManuscriptCitedIds.size > 0) {
    const proc = createCslProcessor({ styleXml, sources });
    works = proc.formatBibliography([...allManuscriptCitedIds]);
  }

  const missing = [...missingSet];
  if (missing.length > 0) {
    const list = missing.map((k) => `@${k}`).join(', ');
    warnings.push(`Unresolved citation key${missing.length === 1 ? '' : 's'} left as written: ${list}.`);
  }

  const styleClass = styleMeta?.class || (styleMeta?.isNoteStyle ? 'note' : 'in-text');
  const isNoteStyle = Boolean(styleMeta?.isNoteStyle ?? styleClass === 'note');

  return {
    styleId,
    style: styleMeta,
    styleClass,
    isNoteStyle,
    bibliographyHeading: bibliographyHeadingForStyle(styleId, styleClass),
    works,
    missing,
    warnings,
    chapterPlans,
  };
}
