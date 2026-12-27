// What in an archive bears on an idea: the agent's plain sentences in, the closest passages out, and the
// agent's choice among them read with care. Used while the person writes, and made to be used elsewhere.
//
// - The search runs on this computer. Nothing the agent remembers is ever shown: it is only searched for.
// - Private passages never reach the shortlist.
// - A quote that isn't in the chosen passage, word for word, makes the answer unusable.

import crypto from 'node:crypto';
import { checkRefsPrivacy, extractJsonObjectWithPredicate } from './judge.mjs';
import { firstOf, ftsAnyOf, getIndexCache, isBookDoc, isDraftDoc, isOwnDoc, loadPassages, privacyEntryFor, searchDocs, toItem } from './passages.mjs';
import { countWords, extractContentTokens, locateVerbatimQuote, normalizeText, splitSentencesWithOffsets } from './text-utils.mjs';
import { loadStaticVectorModel } from '../vectors.mjs';

// Frozen before the unseen evaluation set was opened (docs/quality-eval/while-writing.md).
export const MIN_FIT = 85; // how sure the agent must be that it is the very same idea, 0 to 100
export const SHORTLIST_BOOKS = 20; // passages the agent reads, from books
export const SHORTLIST_OWN = 20; // and from the person's own notes, letters and memories
const CHAPTERS_PER_QUERY = 40;
const NOTES_PER_QUERY = 60;
const DRAFTS_PER_QUERY = 12; // whole chapters, on top of the notes, so that a long draft crowds none of them out
const RECALLED_WEIGHT = 1.3;
const RANK_OFFSET = 8;
const PER_QUERY_RANKS = 80;
const WINDOW_WORDS = 70;
const MAX_WINDOWS = 20_000;
const MAX_SENT_CHARS = 1_000;

export function readSearchAnswer(raw) {
  const got = extractJsonObjectWithPredicate(raw, (o) => typeof o.idea === 'boolean');
  if (!got.ok) return null;
  const line = (v) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, 600) : '');
  const lines = (v, max) => (Array.isArray(v) ? v : []).map(line).filter(Boolean).slice(0, max);
  const recalled = (Array.isArray(got.value.recalled) ? got.value.recalled : [])
    .map((r) => ({ text: line(r?.text), from: line(r?.from) }))
    .filter((r) => r.text)
    .slice(0, 5);
  const plain = [...lines(got.value.same, 4), ...lines(got.value.against, 3)];
  if (got.value.idea !== true || plain.length + recalled.length === 0) return { idea: false };
  return { idea: true, plain, recalled };
}

// Long passages are weighed in pieces of about 70 words, half overlapping, cut between sentences.
function windowsOf(passage, model) {
  if (passage.windows && (!model || passage.windows[0]?.vec)) return passage.windows;
  const { text } = passage;
  const spans = [];
  if (countWords(text) <= WINDOW_WORDS * 1.4) {
    spans.push([0, text.length]);
  } else {
    const s = splitSentencesWithOffsets(text);
    const n = s.map((x) => countWords(text.slice(x.start, x.end)));
    for (let i = 0; i < s.length;) {
      let j = i;
      let words = 0;
      while (j < s.length && words < WINDOW_WORDS * 0.8) words += n[j++];
      spans.push([s[i].start, s[j - 1].end]);
      if (j >= s.length) break;
      let next = i + 1;
      let skipped = n[i];
      while (next < j && skipped < words / 2) skipped += n[next++];
      i = next;
    }
  }
  passage.windows = spans.map(([start, end]) => {
    const slice = text.slice(start, end);
    const counts = new Map();
    const { stems } = extractContentTokens(slice);
    for (const st of stems) counts.set(st, (counts.get(st) || 0) + 1);
    return { start, end, counts, length: stems.length, vec: model ? model.encode(slice) : null };
  });
  return passage.windows;
}

async function rankPassages(queries, passages, model, maybeYield) {
  const windows = [];
  const seen = new Set();
  for (const p of passages) {
    const key = `${p.ref} ${p.charOffset}`;
    if (seen.has(key) || countWords(p.text) < 6) continue;
    seen.add(key);
    await maybeYield();
    for (const w of windowsOf(p, model)) windows.push({ p, w });
    if (windows.length >= MAX_WINDOWS) break;
  }
  if (windows.length === 0) return [];
  const df = new Map();
  let total = 0;
  for (const { w } of windows) {
    total += w.length;
    for (const st of w.counts.keys()) df.set(st, (df.get(st) || 0) + 1);
  }
  const mean = total / windows.length || 1;

  const ranked = new Map();
  const addRanks = (scoreOf, weight, whole = 0) => {
    const best = new Map();
    for (const { p, w } of windows) {
      const s = scoreOf(w);
      if (s > 0 && !(best.get(p)?.s >= s)) best.set(p, { s, w });
    }
    [...best].sort((a, b) => b[1].s - a[1].s).slice(0, PER_QUERY_RANKS).forEach(([p, { w }], rank) => {
      const e = ranked.get(p) || { p, w, rank: Infinity, score: 0 };
      e.score += weight / (RANK_OFFSET + rank);
      if (rank < e.rank) { e.rank = rank; e.w = w; }
      if (whole) e.shares = Math.max(e.shares || 0, best.get(p).s / whole);
      ranked.set(p, e);
    });
  };
  for (const { text, weight } of queries) {
    const terms = [...new Set(extractContentTokens(text).stems)]
      .filter((st) => df.has(st))
      .map((st) => [st, Math.log(1 + (windows.length - df.get(st) + 0.5) / (df.get(st) + 0.5))]);
    addRanks((w) => {
      let s = 0;
      for (const [st, idf] of terms) {
        const n = w.counts.get(st);
        if (n) s += (idf * n * 2.2) / (n + 1.2 * (0.25 + (0.75 * w.length) / mean));
      }
      return s;
    }, weight, terms.reduce((n, [, idf]) => n + idf * 2.2, 0));
    await maybeYield();
    if (model) {
      const v = model.encode(text);
      addRanks((w) => {
        let s = 0;
        for (let d = 0; d < v.length; d++) s += v[d] * w.vec[d];
        return s;
      }, weight);
      await maybeYield();
    }
  }
  return [...ranked.values()].sort((a, b) => b.score - a.score);
}

// Works in the library whose author or title the agent named beside a remembered passage.
function worksNamed(cache, from) {
  const said = ` ${normalizeText(from).replace(/[^a-z0-9]+/g, ' ')} `;
  const out = [];
  for (const w of cache.worksById.values()) {
    const surname = normalizeText(w.author).replace(/[^a-z0-9]+/g, ' ').trim().split(' ').pop() || '';
    const title = normalizeText(w.short || w.title).replace(/[^a-z0-9]+/g, ' ').trim();
    if ((surname.length >= 4 && said.includes(` ${surname} `)) || (title.length >= 5 && said.includes(` ${title} `))) out.push(w.id);
    if (out.length >= 6) break;
  }
  return out;
}

/** `drafts`: the person's drafts are among their own writing. Not while they write one.
    `stays`: nothing of it goes to an agent (near.mjs), so what is kept from agents may be in it. */
export async function findShortlist(archiveDir, idx, answer, keep, maybeYield, { drafts = false, stays = false } = {}) {
  const cache = getIndexCache(idx);
  const model = await loadStaticVectorModel({ archiveDir });
  const queries = [
    ...answer.plain.map((text) => ({ text, weight: 1 })),
    ...answer.recalled.map((r) => ({ text: r.text, weight: RECALLED_WEIGHT, from: r.from })),
  ];
  const books = new Map();
  const own = new Map();
  const chapters = new Map();
  for (const q of queries) {
    const rows = searchDocs(idx, cache, ftsAnyOf(extractContentTokens(q.text)), { drafts });
    for (const r of firstOf(rows, isBookDoc, CHAPTERS_PER_QUERY)) books.set(r.doc_id, r);
    for (const r of firstOf(rows, isOwnDoc, NOTES_PER_QUERY)) own.set(r.doc_id, r);
    for (const r of firstOf(rows, isDraftDoc, DRAFTS_PER_QUERY)) chapters.set(r.doc_id, r);
    for (const workId of q.from ? worksNamed(cache, q.from) : []) {
      for (const r of firstOf(rows, (d) => isBookDoc(d) && d.work_id === workId, 6)) books.set(r.doc_id, r);
    }
    await maybeYield();
  }
  // Books and the person's own writing are ranked apart, or a shelf of books would bury the notes.
  const pick = async (rows, max) => {
    const passages = [];
    for (const p of await loadPassages(archiveDir, idx, cache, [...rows.values()], maybeYield)) {
      // A check can read two files and their links. Even a rejected
      // passage spends some of the time before the next request is due.
      if (keep(p)) passages.push(p);
      await maybeYield();
    }
    const list = (await rankPassages(queries, passages, model, maybeYield)).slice(0, max * 3);
    if (list.length === 0 || stays) return list.slice(0, max);
    const priv = await checkRefsPrivacy(archiveDir, list.map(({ p }) => privacyEntryFor(p)));
    const barred = new Set(priv.excluded.map((e) => e.ref));
    return list.filter(({ p }) => !barred.has(p.ref)).slice(0, max);
  };
  return [...await pick(books, SHORTLIST_BOOKS), ...await pick(new Map([...own, ...chapters]), SHORTLIST_OWN)];
}

export function safeTag(...texts) {
  let tag;
  do tag = crypto.randomBytes(6).toString('hex'); while (texts.some((t) => String(t).includes(tag)));
  return tag;
}

export const sentText = ({ p, w }) => (p.text.length <= MAX_SENT_CHARS ? p.text : p.text.slice(w.start, w.end)).trim();

/** The chosen passage as { item, words }, null for silence, or undefined when the answer can't be used. */
export function readChoice(raw, shortlist, agent) {
  const got = extractJsonObjectWithPredicate(raw, (o) => 'choice' in o);
  if (!got.ok) return undefined;
  const { choice, fit, relation, quote, sentence } = got.value;
  if (choice === null || choice === 0) return null;
  const picked = Number.isInteger(choice) ? shortlist[choice - 1] : undefined;
  if (!picked || !Number.isFinite(fit) || !['agrees', 'contradicts'].includes(relation)) return undefined;
  if (fit < MIN_FIT) return null;
  // The words must be in what the agent was given, exactly: nothing it made up is ever shown.
  const seen = typeof quote === 'string' ? locateVerbatimQuote(sentText(picked), quote, { wholeWords: true }) : null;
  const n = seen ? countWords(seen.quote) : 0;
  if (n < 4 || n > 60) return undefined;
  const item = toItem(picked.p, seen.quote, relation, { judged: true, agent, fit });
  const words = typeof sentence === 'string' ? sentence.slice(0, 300) : null;
  return item ? { item, words } : undefined;
}
