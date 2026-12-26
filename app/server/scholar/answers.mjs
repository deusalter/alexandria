// Where a chapter answers something you marked: one statement in one paragraph, against one statement of the mark.
//
// - Whole statements only. A scrap of a sentence, a line of an index and two words that always go together
//   ("the day dawns") are no answer, and a name that both have is none either. Silence is the usual result, and a good one.
// - Two words at least must meet, one of them the same word, and both statements must be close as a whole.
// - How rare a word is, is counted over all your books. Everything runs on this computer, without an agent.
//
// How the numbers were chosen, and what they find: docs/quality-eval/marks-in-their-place.md.

import crypto from 'node:crypto';
import path from 'node:path';
import { readJsonIfExists } from '../fs-atomic.mjs';
import { withArchiveIndex } from '../index-db.mjs';
import { eachWord } from '../index-words.mjs';
import { loadStaticVectorModel } from '../vectors.mjs';
import {
  countWords, createYieldBudget, extractContentTokens, isBoilerplateBlock, isBoilerplateChapter,
  splitSentencesWithOffsets, stemWord,
} from '../connections/text-utils.mjs';

const LINE = 1.05; // all in all
const COVER = 0.42; // how much of each statement finds its like in the other
const NEAR = 0.35; // how close the two are as wholes
const LINE_BY_WORD = 1.0; // the first two without a model for meaning, when only the same words count
const COVER_BY_WORD = 0.55;
const RARE = 3; // a word worth starting from
const TOP = 7.5; // no word weighs more
const MASS = 7; // what the words that meet must weigh together
const MAX_WORDS = 24;
const PARAGRAPH = 80; // words, about
const FEWEST = 2_000; // paragraphs: a small shelf says little about how rare a word is
const SAMPLE = 48; // chapters, to learn what all passages have in common
const MAX_CHAPTERS = 12; // kept ready
const MAX_VECTORS = 40_000;
const MAX_PAIRS = 50_000;

const shelves = new Map(); // archive -> what its books have in common, and the chapters read lately
const readings = new Map(); // archive -> the one that is being read
const vectors = new Map(); // word -> its vector

const dot = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };
const textOf = (b) => (Array.isArray(b?.lines)
  ? b.lines.map((l) => (typeof l === 'string' ? l : l?.text || '')).join('\n')
  : typeof b?.text === 'string' ? b.text : '');

function vectorOf(model, word) {
  let v = vectors.get(word);
  if (!v) {
    if (vectors.size >= MAX_VECTORS) vectors.clear();
    vectors.set(word, v = model.encode(word));
  }
  return v;
}

// ---- what your books have in common ----

async function readShelf(archiveDir, idx, model, stamp, maybeYield) {
  const counts = new Map();
  let total = 0;
  await eachWord(idx, 'cnt', (term, cnt) => {
    total += cnt;
    if (!/^[a-z]{3,}$/.test(term)) return;
    const stem = stemWord(term);
    counts.set(stem, (counts.get(stem) || 0) + cnt);
  });
  await maybeYield();
  // What all passages share says nothing about any two of them, and is taken off before they are compared.
  let common = null;
  if (model) {
    common = new Float64Array(model.dim);
    const texts = idx.db.prepare('SELECT dir_name, file_name FROM texts ORDER BY dir_name, seq').all();
    let taken = 0;
    for (let i = 0; i < texts.length; i += Math.max(1, texts.length / SAMPLE)) {
      const t = texts[Math.floor(i)];
      const chapter = await readJsonIfExists(path.join(archiveDir, 'books', t.dir_name, 'text', t.file_name), null).catch(() => null);
      for (const b of (Array.isArray(chapter?.blocks) ? chapter.blocks : []).slice(0, 40)) {
        const text = textOf(b);
        if (countWords(text) < 12) continue;
        const v = model.encode(text, { maxTokens: 64 });
        for (let d = 0; d < v.length; d++) common[d] += v[d];
        taken++;
      }
      await maybeYield();
    }
    for (let d = 0; d < common.length; d++) common[d] /= taken || 1;
  }
  return { stamp, model, counts, paragraphs: Math.max(FEWEST, total / PARAGRAPH), common, chapters: new Map(), pairs: new Map() };
}

function wholeOf(shelf, text) {
  const v = Float64Array.from(shelf.model.encode(text));
  for (let d = 0; d < v.length; d++) v[d] -= shelf.common[d];
  const n = Math.sqrt(dot(v, v)) || 1;
  for (let d = 0; d < v.length; d++) v[d] /= n;
  return v;
}

// ---- statements ----

// The words that carry a statement, each once, with where it stands and what it weighs.
function wordsOf(shelf, text) {
  const out = new Map();
  for (const m of text.matchAll(/[\p{L}\p{M}’']+/gu)) {
    const { tokens, stems } = extractContentTokens(m[0]);
    if (stems.length === 0 || out.has(stems[0])) continue;
    const weight = Math.min(TOP, Math.log((shelf.paragraphs + 1) / ((shelf.counts.get(stems[0]) || 0) + 1)));
    const name = /^\p{Lu}/u.test(m[0]) ? (/[.!?:]['"’”)]*\s*$|^[\s'"‘“(]*$/.test(text.slice(0, m.index)) ? 1 : 2) : 0; // 1: it may only begin the sentence
    out.set(stems[0], { stem: stems[0], word: tokens[0], weight: Math.max(0.1, weight), name, at: [m.index, m.index + m[0].length] });
  }
  return [...out.values()];
}

// The lines of an index or of a table of contents have no verb between them: "Difficulties on the theory of descent. Transitions."
// Nor does anybody call out or ask there, as in a poem: "O Captain! my Captain!"
const SAYS = /\b(?:is|are|was|were|be|been|am|has|have|had|do|does|did|will|would|shall|should|can|could|may|might|must|i|we|he|it|they|you|who|which|that)\b/i;
const isIndex = (sentences) => sentences.length >= 5 && sentences.filter((s) => SAYS.test(s) || /[!?]["'”’)\]]*\s*$/.test(s)).length < sentences.length / 4;

// A sentence, two when the first is short, or a long part of one.
function statementsOf(shelf, text, { pairs }) {
  const out = [];
  const add = (from, to, whole) => {
    while (from < to && /\s/.test(text[from])) from++;
    while (to > from && /\s/.test(text[to - 1])) to--;
    const said = text.slice(from, to);
    if (pairs && /,\s*\d+[.,]?\s|\d\.?$/.test(said)) return; // a line of an index
    const words = wordsOf(shelf, said);
    if (words.length > MAX_WORDS || words.length < (whole ? 3 : 4) || countWords(said) < (whole ? 5 : 8)) return;
    out.push({ start: from, text: said, words, weight: words.reduce((n, w) => n + w.weight, 0), whole: null });
  };
  const sentences = splitSentencesWithOffsets(text);
  sentences.forEach((s, i) => {
    const said = text.slice(s.start, s.end);
    add(s.start, s.end, true);
    if (pairs && sentences[i + 1] && countWords(said) < 14) add(s.start, sentences[i + 1].end, true);
    const parts = said.split(/(?<=[;:—])|(?<=,)(?= (?:and|but|so|for|yet|nor) )/);
    if (parts.length < 2) return;
    let at = s.start;
    // What you marked is yours to cut short: a part of it may be a statement of three words.
    for (const p of parts) { add(at, at + p.length, !pairs); at += p.length; }
  });
  return out;
}

function readChapter(shelf, chapter) {
  const statements = [];
  const byStem = new Map();
  if (!isBoilerplateChapter(chapter, chapter.author || '')) {
    (Array.isArray(chapter.blocks) ? chapter.blocks : []).forEach((b, i) => {
      const text = textOf(b);
      if (!text || isBoilerplateBlock(text, { kind: b.kind || 'p' })) return;
      const blockId = typeof b.id === 'string' && b.id ? b.id : `${chapter.id}:${Number.isFinite(b.n) ? b.n : i + 1}`;
      if (isIndex(splitSentencesWithOffsets(text).map((s) => text.slice(s.start, s.end)))) return;
      for (const s of statementsOf(shelf, text, { pairs: true })) {
        s.blockId = blockId;
        statements.push(s);
        for (const w of s.words) {
          if (w.weight < RARE) continue;
          if (!byStem.has(w.stem)) byStem.set(w.stem, []);
          byStem.get(w.stem).push(s);
        }
      }
    });
  }
  return { byStem, found: new Map() };
}

// ---- one statement against another ----

function compare(shelf, mine, theirs) {
  const near = new Float64Array(theirs.words.length);
  const meets = [];
  let found = 0;
  for (const x of mine.words) {
    let best = 0;
    let at = -1;
    theirs.words.forEach((y, j) => {
      let s = 0;
      if (x.stem === y.stem) s = 1;
      else if (shelf.model) s = Math.max(0, Math.min(0.9, (dot(vectorOf(shelf.model, x.word), vectorOf(shelf.model, y.word)) - 0.35) / 0.65));
      if (s > best) { best = s; at = j; }
      if (s > near[j]) near[j] = s;
    });
    found += best * x.weight;
    if (at < 0) continue;
    const y = theirs.words[at];
    const weight = best * Math.min(x.weight, y.weight);
    const isName = x.name && y.name && x.name + y.name > 2;
    if (weight >= 1.8 && !isName && !meets.some((m) => m.y === y)) meets.push({ y, weight });
  }
  let covered = 0;
  near.forEach((s, j) => { covered += s * theirs.words[j].weight; });
  const a = found / mine.weight;
  const b = covered / theirs.weight;
  return { cover: a + b ? (2 * a * b) / (a + b) : 0, meets, mass: meets.reduce((n, m) => n + m.weight, 0) };
}

// How many passages have both words close together, counted no further than makes a difference: what is often said
// together is no answer. Each pair is looked up once.
function together(shelf, idx, a, b) {
  const [x, y] = [a, b].map((w) => (w.stem.length >= 4 && w.word.startsWith(w.stem) ? `"${w.stem}"*` : `"${w.word}"`)).sort();
  const pair = `NEAR(${x} ${y}, 40)`;
  let n = shelf.pairs.get(pair);
  if (n === undefined) {
    try {
      n = idx.db.prepare("SELECT count(*) AS n FROM (SELECT 1 FROM search_fts JOIN search_docs ON search_docs.doc_id = search_fts.rowid WHERE search_fts MATCH ? AND search_docs.kind = 'book' LIMIT ?)")
        .get(pair, Math.ceil(2 + (shelf.paragraphs / 6_250) * 250)).n;
    } catch {
      n = Infinity;
    }
    if (shelf.pairs.size >= MAX_PAIRS) shelf.pairs.clear();
    shelf.pairs.set(pair, n);
  }
  return n;
}
const tooOften = (shelf, n) => 0.2 * Math.max(0, Math.log((Math.max(0, n - 2) / shelf.paragraphs) * 6_250));

async function answerTo(shelf, idx, chapter, text, maybeYield) {
  const [cover, line] = shelf.model ? [COVER, LINE] : [COVER_BY_WORD, LINE_BY_WORD];
  const close = [];
  for (const mine of statementsOf(shelf, text, { pairs: false })) {
    const seen = new Set();
    for (const w of mine.words) for (const theirs of chapter.byStem.get(w.stem) || []) {
      if (seen.has(theirs)) continue;
      seen.add(theirs);
      if (seen.size % 64 === 0) await maybeYield();
      const c = compare(shelf, mine, theirs);
      if (c.cover < cover || c.meets.length < 2 || c.mass < MASS) continue;
      let near = 0;
      if (shelf.model) {
        near = dot(mine.whole ||= wholeOf(shelf, mine.text), theirs.whole ||= wholeOf(shelf, theirs.text));
        if (near < NEAR) continue;
      }
      const score = c.cover + 0.6 * near + 0.03 * Math.min(c.mass, 14);
      if (score >= line) close.push({ score, theirs, words: c.meets.map((m) => m.y) });
    }
  }
  // The closest first: looking a pair up takes time, and most need not be.
  close.sort((a, b) => b.score - a.score);
  let best = null;
  for (const { score: before, theirs, words } of close) {
    if (before <= (best?.score || 0)) break;
    const rare = [...words].sort((a, b) => b.weight - a.weight);
    let often = Infinity;
    for (let i = 1; i < rare.length && tooOften(shelf, often) > 0; i++) for (let j = 0; j < i && tooOften(shelf, often) > 0; j++) {
      await maybeYield();
      often = Math.min(often, together(shelf, idx, rare[i], rare[j]));
    }
    const score = before - tooOften(shelf, often);
    if (score < line || score <= (best?.score || 0)) continue;
    words.sort((a, b) => a.at[0] - b.at[0]);
    best = {
      score,
      sharedWords: words.map((y) => y.word),
      at: {
        blockId: theirs.blockId,
        start: theirs.start,
        end: theirs.start + theirs.text.length,
        words: words.map((y) => [theirs.start + y.at[0], theirs.start + y.at[1]]),
      },
    };
  }
  return best;
}

/**
 * What you marked elsewhere that a statement in this chapter answers. chapter: { id, title, author, blocks },
 * marks: [{ key, quote, note }]. -> Map of key -> { score, sharedWords, at: { blockId, start, end, words } },
 * offsets counted in the block's own text. model: null for the same words only.
 */
export async function answersIn(archiveDir, chapter, marks, { model = undefined } = {}) {
  const out = new Map();
  const maybeYield = createYieldBudget(12);
  const key = path.resolve(archiveDir);
  if (model === undefined) model = await loadStaticVectorModel({ archiveDir });
  return withArchiveIndex(archiveDir, async (idx) => {
    if (idx.isColdIndexing()) return out;
    if (idx.watching || !idx._hasSyncedOnce) await idx.sync();
    const stamp = JSON.stringify(idx.db.prepare('SELECT count(*) AS n, sum(chars) AS chars FROM texts').get());
    let shelf = shelves.get(key);
    if (!shelf || shelf.stamp !== stamp || shelf.model !== model) {
      // Two chapters opened one after the other wait for the same reading of it.
      let reading = readings.get(key);
      if (reading?.stamp !== stamp || reading.model !== model) {
        const own = reading = { stamp, model, shelf: readShelf(archiveDir, idx, model, stamp, maybeYield).finally(() => { if (readings.get(key) === own) readings.delete(key); }) };
        readings.set(key, own);
      }
      shelves.set(key, shelf = await reading.shelf);
    }
    const words = crypto.createHash('sha1').update(JSON.stringify([chapter.title, chapter.blocks])).digest('hex');
    let read = shelf.chapters.get(chapter.id);
    if (read?.words !== words) {
      read = { ...readChapter(shelf, chapter), words };
      if (shelf.chapters.size >= MAX_CHAPTERS) shelf.chapters.delete(shelf.chapters.keys().next().value);
      shelf.chapters.set(chapter.id, read);
    }
    for (const mark of marks) {
      let best = null;
      for (const text of [mark.quote, mark.note]) {
        if (!text) continue;
        if (!read.found.has(text)) {
          await maybeYield();
          read.found.set(text, await answerTo(shelf, idx, read, text, maybeYield));
        }
        const got = read.found.get(text);
        if (got && got.score > (best?.score || 0)) best = got;
      }
      if (best) out.set(mark.key, best);
    }
    return out;
  });
}
