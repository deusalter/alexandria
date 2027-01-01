// One place that decides what an agent is told for Reader questions (Explain, Ask, thread
// replies, and Quick questions — and ready for Notes & Studio callers to plug in).
//
// Hard invariants enforced here once:
// 1. Privacy: uses ONLY the existing privacy functions (`exclusionsForAgents`,
//    `loadArchiveExclusionMap`, `matchExclusion`, `isMemoryEntryExcluded`,
//    `filterPriorTurnsForPrivacy`, `closedNames`/`withoutNames`, `given`).
// 2. Horizon: NOTHING after the furthest place read or the end of the page in view (whichever
//    is later) may ever enter context — not later blocks, footnotes, chapter titles, earlier
//    questions/answers, notes/marks, search hits, agent memory, or cached story-so-far.
// 3. Per-book "leave out": anything the person chose to leave out for this book stays out.
// 4. Budget order (a -> b -> c -> d -> e) with leftover room rolling forward so total stays
//    within KNOWS_MAX_CHARS (12,000), and Quick mode gets ONLY a, the thread, and 2 nearest of b.
import fs from 'node:fs/promises';
import path from 'node:path';
import { withArchiveIndex } from '../archive.mjs';
import { displayBook, displayChapter } from '../book-title.mjs';
import { chapterNameAt, displayHeadingTitle } from '../book-headings.mjs';
import { STOP_WORDS } from '../connections/text-utils.mjs';
import { atomicWriteJson, readJsonIfExists, safeResolve } from '../fs-atomic.mjs';
import { inspectOwnPlansDir } from '../manuscripts/chapter-ties.mjs';
import { formatChapterId } from '../manuscripts/paths.mjs';
import { closedNames, withoutNames } from '../memory/closed-names.mjs';
import { pointedAtNow, readOnce, stillQuoted, tellsWithheld } from '../memory/as-given.mjs';
import { withArchiveLock } from '../memory/lock.mjs';
import { withPrivacyReadScope } from '../memory/read-scope.mjs';
import {
  exclusionsForAgents,
  loadArchiveExclusionMap,
  matchExclusion,
  resolveAnchorRef,
} from '../memory/index.mjs';
import { parseLinkedNoteRef, notesThatMayBeAsked, readAllowedLinkedNote } from '../memory/linked-notes.mjs';
import { studioNotes } from '../notes/store.mjs';
import { askedFor, findPassages } from '../search.mjs';
import { anchorPlaces, bookWords, notePlace } from '../passage-blocks.mjs';
import { compareNoteOrder, hasChapterReferenceHint, inFolders, isEverydayNoteTitle, isOldPaper, novelOf, novelOfNote, parseMentionedChapters, textMentionsNoteTitle } from '../team/novel.mjs';
import { safeRejectedForChapter } from '../team/rejected.mjs';
import { AGENT_DISPLAY_NAME } from './cli.mjs';
import { draftAsBook, draftNear } from './draft-near.mjs';
import { given } from '../../ui/desk/withheld.js';

export const KNOWS_MAX_BLOCK_CHARS = 2_400;
export const KNOWS_MAX_CHARS = 12_000;
export const QUICK_MAX_CHARS = 3_600;

// Share of the 12,000-char room in priority order (a -> b -> c -> d -> e); unused room rolls forward.
const SHARE_A_CORE = 3_600;
const WHOLE_PAGE_A_CORE = 7_500;
const LONG_NOTE_CAP = 18_000;
const CAP_A = 5_500;
const AFTER_BLOCKS_CAP_FULL = 900;
const AFTER_BLOCKS_CAP_QUICK = 500;
const SHARE_B = 3_000;
const CAP_B = 4_200;
const SHARE_C = 1_200;
const CAP_C = 1_600;
const SHARE_D = 1_600;
const CAP_D = 2_600;
const SHARE_E = 2_000;
const CAP_E = 2_800;

const QUICK_A_CAP = 2_400;
const QUICK_B_CAP = 1_200;
const QUICK_B_COUNT = 2;

const MAX_RELEVANT_THREADS = 6;
const MAX_OTHER_QUESTIONS = 25;
const MAX_BOOK_NOTES = 8;
const MAX_EARLIER_HITS = 6;
const MAX_STORY_ENTRIES = 12;
const SEARCH_MAX_CHAPTERS = 8;

const PRONOUN_RE = /\b(?:he|him|his|himself|she|her|hers|herself|they|them|their|theirs|themselves|we|us|our|ours)\b/i;
const TEXT_REF_IN_PROSE_RE = /\b(t-[a-z0-9][a-z0-9-]*)(?::(\d+))?\b/gi;

// Common capitalized sentence starters that are not proper names.
const COMMON_CAPS = new Set(
  (
    'a an and are as at be because been before being between both but by can could did do does doing done down ' +
    'during each either else enough even ever every everyone everything few first for from further had has have ' +
    'having he her here herself him himself his how however i if in indeed inside instead into is it its itself ' +
    'just keep kept knew know last later least leave left less let like little long look looked made make many ' +
    'may me might more most much must my myself near never new next night no none nor not nothing now of off ' +
    'often oh on once one only open or other others our ours out outside over own perhaps quite rather really ' +
    'right said same saw say says see seem seemed seen several shall she should since so some someone something ' +
    'sometimes soon still stood stop stopped such suddenly sure take taken tell than that the their them ' +
    'themselves then there these they thing things think this those though thought three through thus time to ' +
    'today together told too took toward towards true truly turn turned two under until up upon us very wait ' +
    'was way we well went were what whatever when where whether which while who whom whose why will with ' +
    'within without would yes yet you your yours yourself alas ah come go listen look wait stop don didn ' +
    'doesn won wouldn couldn shouldn isn aren wasn weren haven hasn hadn chapter part book section prologue ' +
    'epilogue monday tuesday wednesday thursday friday saturday sunday january february march april may june ' +
    'july august september october november december mr mrs ms miss dr sir lord lady explain more passage page'
  ).split(/\s+/)
);

// Meta-words common in reader questions ("Explain this passage", "Who is speaking?")
// that should not drive book-wide search or topic matching when taken from the question itself.
const QUESTION_META_WORDS = new Set(
  (
    'passage passages excerpt paragraph paragraphs sentence sentences page pages line lines ' +
    'explain explanation explaining explained clarify summarize summary ' +
    'speaking speaker speaks spoke talking talk talked happening happen happens happened ' +
    'going mean meaning means meant refer refers referring referred pronoun pronouns ' +
    'earlier previous previously mentioned mention discussed discuss question questions ' +
    'answer answers answered book novel chapter chapters scene section text words word ' +
    'reader deeper grammar tone'
  ).split(/\s+/)
);

function httpError(statusCode, message) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

function extractBlockText(block, { withEmphasis = false } = {}) {
  if (!block || typeof block !== 'object') return '';
  let text = '';
  if (typeof block.text === 'string') {
    text = block.text;
    if (withEmphasis && Array.isArray(block.em) && block.em.length > 0) {
      const spans = block.em
        .filter((s) => Array.isArray(s) && Number.isInteger(s[0]) && Number.isInteger(s[1]) && s[1] > s[0] && s[0] >= 0 && s[1] <= text.length)
        .sort((a, b) => a[0] - b[0]);
      if (spans.length > 0) {
        let out = '';
        let cursor = 0;
        for (const [start, end] of spans) {
          if (start < cursor) continue;
          out += text.slice(cursor, start);
          const inner = text.slice(start, end);
          const lead = /^\s*/.exec(inner)[0];
          const trail = /\s*$/.exec(inner)[0];
          const mid = inner.slice(lead.length, inner.length - trail.length);
          out += mid ? `${lead}*${mid}*${trail}` : inner;
          cursor = end;
        }
        out += text.slice(cursor);
        text = out;
      }
    }
  } else text = bookWords(block);
  if (block.speaker) text = `${block.speaker}: ${text}`;
  return text.trim();
}

function footnoteText(fn) {
  if (!fn || typeof fn !== 'object') return '';
  if (Array.isArray(fn.paragraphs)) return fn.paragraphs.map((p) => String(p || '').trim()).filter(Boolean).join(' ');
  return String(fn.text || '').trim();
}

function clipText(str, maxChars) {
  const s = String(str || '').trim();
  if (s.length <= maxChars) return s;
  const cut = s.slice(0, maxChars - 1);
  const space = cut.lastIndexOf(' ');
  return (space > maxChars * 0.6 ? cut.slice(0, space) : cut).trimEnd() + '…';
}

const BEST_ANSWER_MAX_CHARS = 700;
const SHORT_ANSWER_MAX_CHARS = 240;

/** Whole answer up to maxChars; if shortened, ends with " […]" so the agent knows it is partial. */
function wholeAnswer(text, maxChars = BEST_ANSWER_MAX_CHARS) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  if (clean.length <= maxChars) return clean;
  const limit = Math.max(40, maxChars - 4);
  const sents = clean.match(/[^.!?]+[.!?]+(?:\s+|$)/g);
  if (sents && sents.length > 0) {
    let out = '';
    for (const s of sents) {
      const part = s.trim();
      const cand = out ? `${out} ${part}` : part;
      if (cand.length > limit) break;
      out = cand;
    }
    if (out.length >= limit * 0.45) return `${out} […]`;
  }
  const cut = clean.slice(0, limit);
  const space = cut.lastIndexOf(' ');
  return `${(space > limit * 0.6 ? cut.slice(0, space) : cut).trimEnd()} […]`;
}

/** First one or two plain sentences of an answer; when shortened, ends with " […]". */
function firstSentences(text, maxChars = SHORT_ANSWER_MAX_CHARS) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  if (clean.length <= maxChars) return clean;
  const limit = Math.max(40, maxChars - 4);
  const sents = clean.match(/[^.!?]+[.!?]+(?:\s+|$)/g);
  if (sents && sents.length > 0) {
    let out = sents[0].trim();
    if (out.length <= limit && sents.length > 1 && out.length + 1 + sents[1].trim().length <= limit) {
      out += ' ' + sents[1].trim();
    }
    if (out.length <= limit) return `${out} […]`;
  }
  const cut = clean.slice(0, limit);
  const space = cut.lastIndexOf(' ');
  return `${(space > limit * 0.6 ? cut.slice(0, space) : cut).trimEnd()} […]`;
}

function normalizePlaceRef(raw) {
  if (!raw) return null;
  if (typeof raw === 'string') {
    const s = raw.trim();
    if (!s) return null;
    if (s.includes(':')) {
      const textId = s.split(/[:#]/)[0];
      return { textId, block: s };
    }
    return { textId: s, block: null };
  }
  if (typeof raw !== 'object') return null;
  const rawBlock = raw.block !== undefined && raw.block !== null && String(raw.block).trim()
    ? String(raw.block).trim()
    : (typeof raw.blockId === 'string' && raw.blockId.trim() ? raw.blockId.trim() : null);
  let textId = typeof raw.textId === 'string' && raw.textId.trim() ? raw.textId.trim() : null;
  if (!textId && typeof raw.ref === 'string' && raw.ref.trim().startsWith('t-')) {
    textId = raw.ref.trim().split(/[:#]/)[0];
  }
  if (!textId && rawBlock && rawBlock.startsWith('t-') && rawBlock.includes(':')) {
    textId = rawBlock.split(/[:#]/)[0];
  }
  if (!textId && !rawBlock) return null;
  const out = { textId, block: rawBlock };
  if (raw.end === true) out.end = true;
  if (Number.isInteger(raw.chapterIdx)) out.chapterIdx = raw.chapterIdx;
  if (Number.isInteger(raw.blockIdx)) out.blockIdx = raw.blockIdx;
  return out;
}

export function normalizeExplainInput(rawExplain, existingThread = null, rawPrompt = '') {
  const isExplainThread = existingThread?.kind === 'explain';
  if (!rawExplain && !isExplainThread) return null;
  const obj = rawExplain && typeof rawExplain === 'object' && !Array.isArray(rawExplain) ? rawExplain : {};
  const cleanPrompt = typeof rawPrompt === 'string' ? rawPrompt.trim() : '';

  let depth = typeof obj.depth === 'string' ? obj.depth.trim().toLowerCase() : '';
  if (depth !== 'brief' && depth !== 'more' && depth !== 'followup') {
    if (!existingThread) depth = 'brief';
    else depth = cleanPrompt ? 'followup' : 'more';
  }

  return {
    depth,
    wholePage: Boolean(obj.wholePage ?? existingThread?.explain?.wholePage),
    pageStart: normalizePlaceRef(obj.pageStart),
    pageEnd: normalizePlaceRef(obj.pageEnd),
    passageEnd: normalizePlaceRef(obj.passageEnd),
    furthest: normalizePlaceRef(obj.furthest),
  };
}

export function defaultExplainPrompt(explainSpec) {
  if (!explainSpec) return '';
  if (explainSpec.depth === 'more') return 'More';
  return explainSpec.wholePage ? 'Explain this page' : 'Explain this passage';
}

export function comparePos(a, b) {
  if (!a && !b) return 0;
  if (!a) return -1;
  if (!b) return 1;
  if (a.chapterIdx !== b.chapterIdx) return a.chapterIdx - b.chapterIdx;
  return a.blockIdx - b.blockIdx;
}

function resolveBlockIdx(blocks, textId, blockSpec, quote = '', { defaultEnd = false } = {}) {
  if (!Array.isArray(blocks) || blocks.length === 0) return -1;
  let idx = -1;
  if (blockSpec) {
    const spec = String(blockSpec).trim();
    const fullBlockId = spec.includes(':') ? spec : `${textId}:${spec}`;
    const numMatch = spec.match(/(\d+)$/);
    const blockNum = numMatch ? Number(numMatch[1]) : NaN;
    idx = blocks.findIndex((b) => b && (b.id === spec || b.id === fullBlockId));
    if (idx < 0 && !Number.isNaN(blockNum)) idx = blocks.findIndex((b) => b?.n === blockNum);
    if (idx < 0 && !Number.isNaN(blockNum) && blockNum >= 1 && blockNum <= blocks.length) idx = blockNum - 1;
  }
  if (idx < 0 && quote) {
    const needle = String(quote).replace(/\s+/g, ' ').trim().slice(0, 60);
    if (needle) {
      idx = blocks.findIndex((b) => extractBlockText(b).replace(/\s+/g, ' ').includes(needle));
    }
  }
  if (idx < 0) {
    return defaultEnd ? blocks.length - 1 : 0;
  }
  return Math.max(0, Math.min(blocks.length - 1, idx));
}

function bookHasAnyExclusion(exclusions, workId, chaptersUpToHorizon, archiveMap, storyUpdatedAt = null) {
  if (!exclusions || !Array.isArray(exclusions.items) || exclusions.items.length === 0) return false;
  if (matchExclusion(exclusions, workId, { workId, kind: 'work' }, archiveMap)) return true;
  const textIdSet = new Set(chaptersUpToHorizon.map((c) => c.textId || c.id));
  for (const ch of chaptersUpToHorizon) {
    const tid = ch.textId || ch.id;
    if (matchExclusion(exclusions, tid, { workId, textId: tid, kind: 'text' }, archiveMap)) return true;
  }
  const rulesChangedAfterStory = !storyUpdatedAt || !exclusions.updated || exclusions.updated > storyUpdatedAt;
  for (const ex of exclusions.items) {
    const ref = typeof ex?.ref === 'string' ? ex.ref : '';
    if (!ref) continue;
    if (ref === workId) return true;
    if (ref.startsWith('t-')) {
      const tid = ref.split(/[:#]/)[0];
      if (textIdSet.has(tid)) return true;
    }
    if (rulesChangedAfterStory && (ref === 'all:notes' || (ref.startsWith('a-') && archiveMap?.annotationToWork?.get(ref)?.workId === workId))) {
      return true;
    }
  }
  return false;
}

// ---------- Per-book "story so far" store (books/<workId>/story.json) ----------

function storyFilePath(archiveDir, workId) {
  return safeResolve(archiveDir, 'books', workId, 'story.json');
}

function normalizeStoryEntry(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const summary = typeof raw.summary === 'string' ? raw.summary.trim() : '';
  const h = raw.horizon && typeof raw.horizon === 'object' ? raw.horizon : null;
  if (!summary || !h || typeof h.textId !== 'string' || !Number.isInteger(h.chapterIdx) || !Number.isInteger(h.blockIdx)) {
    return null;
  }
  return {
    horizon: {
      textId: h.textId,
      chapterIdx: h.chapterIdx,
      blockId: typeof h.blockId === 'string' ? h.blockId : null,
      blockIdx: h.blockIdx,
    },
    summary,
    agent: typeof raw.agent === 'string' ? raw.agent : null,
    threadId: typeof raw.threadId === 'string' ? raw.threadId : null,
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : null,
  };
}

export async function readBookStory(archiveDir, workId) {
  if (typeof workId !== 'string' || !/^w-[a-z0-9._-]+$/i.test(workId.trim())) {
    return { version: 1, workId: workId || '', entries: [], latest: null };
  }
  const cleanWorkId = workId.trim();
  const raw = await readJsonIfExists(storyFilePath(archiveDir, cleanWorkId), null);
  const entries = (Array.isArray(raw?.entries) ? raw.entries : [])
    .map(normalizeStoryEntry)
    .filter(Boolean)
    .sort((a, b) => comparePos(a.horizon, b.horizon));
  return {
    version: 1,
    workId: cleanWorkId,
    entries,
    latest: entries.length > 0 ? entries[entries.length - 1] : null,
  };
}

export async function readBookStoryAtHorizon(archiveDir, workId, horizon, { exclusions = null, archiveMap = null, chapters = [] } = {}) {
  if (!horizon) return null;
  const story = await readBookStory(archiveDir, workId);
  if (story.entries.length === 0) return null;

  let chosen = null;
  for (const entry of story.entries) {
    if (comparePos(entry.horizon, horizon) <= 0) {
      chosen = entry;
    }
  }
  if (!chosen) return null;

  if (exclusions && exclusions.items.length > 0) {
    const upTo = chapters.slice(0, chosen.horizon.chapterIdx + 1);
    if (bookHasAnyExclusion(exclusions, workId, upTo, archiveMap, chosen.updatedAt)) {
      return null;
    }
  }
  return chosen;
}

export async function saveBookStory(archiveDir, workId, { horizon, summary, agent = null, threadId = null }) {
  const cleanSummary = typeof summary === 'string' ? summary.trim() : '';
  if (!cleanSummary || !workId || !horizon || !Number.isInteger(horizon.chapterIdx) || !Number.isInteger(horizon.blockIdx)) {
    return null;
  }
  const resolvedArchiveDir = path.resolve(archiveDir);
  const metaPath = safeResolve(resolvedArchiveDir, 'books', workId, 'meta.json');
  const metaExists = await fs.access(metaPath).then(() => true, () => false);
  if (!metaExists) return null;

  return withArchiveLock(resolvedArchiveDir, `story:${workId}`, async () => {
    const existing = await readBookStory(resolvedArchiveDir, workId);
    const entry = {
      horizon: {
        textId: horizon.textId,
        chapterIdx: horizon.chapterIdx,
        blockId: horizon.blockId || null,
        blockIdx: horizon.blockIdx,
      },
      summary: clipText(cleanSummary, CAP_C),
      agent: agent || null,
      threadId: threadId || null,
      updatedAt: new Date().toISOString(),
    };

    const kept = existing.entries.filter((e) => {
      if (e.horizon.chapterIdx === entry.horizon.chapterIdx) {
        return e.horizon.blockIdx < entry.horizon.blockIdx;
      }
      return true;
    });
    const sameChap = kept.filter((e) => e.horizon.chapterIdx === entry.horizon.chapterIdx);
    const others = kept.filter((e) => e.horizon.chapterIdx !== entry.horizon.chapterIdx);
    const next = [...others, ...sameChap.slice(-1), entry]
      .sort((a, b) => comparePos(a.horizon, b.horizon));

    const bounded = next.length <= MAX_STORY_ENTRIES
      ? next
      : [next[0], ...next.slice(-(MAX_STORY_ENTRIES - 1))];

    const doc = { version: 1, workId, entries: bounded };
    await atomicWriteJson(storyFilePath(resolvedArchiveDir, workId), doc);
    return entry;
  });
}

import { bookAllowance, readBookLeftOut, setBookLeftOut } from '../memory/book-left-out.mjs';
export { bookAllowance, readBookLeftOut, setBookLeftOut };

// ---------- Search-term extraction ----------

function stripPossessive(s) {
  return String(s || '').replace(/['’]s$/i, '');
}

function extractProperNames(text) {
  const names = [];
  const seen = new Set();
  const add = (raw) => {
    const clean = stripPossessive(raw.replace(/^['"‘“(\[]+|['"’”)\],.;:!?]+$/g, '').trim());
    if (!clean || clean.length < 2) return;
    const low = clean.toLowerCase();
    if (COMMON_CAPS.has(low) || STOP_WORDS.has(low) || seen.has(low)) return;
    seen.add(low);
    names.push(clean);
  };

  const midRe = /(?:[a-z,;:—–-]\s+)(["'‘“]?[A-Z\p{Lu}][\p{L}'’-]{1,28}(?:\s+[A-Z\p{Lu}][\p{L}'’-]{1,28})?)/gu;
  for (const m of String(text || '').matchAll(midRe)) {
    const phrase = m[1].replace(/^["'‘“]+/, '');
    const parts = phrase.split(/\s+/);
    if (parts.length === 2 && !COMMON_CAPS.has(stripPossessive(parts[0]).toLowerCase()) && !COMMON_CAPS.has(stripPossessive(parts[1]).toLowerCase())) {
      add(phrase);
    }
    for (const p of parts) add(p);
  }

  const allCapRe = /\b([A-Z\p{Lu}][\p{L}'’-]{2,28})\b/gu;
  for (const m of String(text || '').matchAll(allCapRe)) {
    add(m[1]);
  }
  return names;
}

function extractRareTerms(text, { ignoreMeta = false } = {}) {
  const counts = new Map();
  const words = String(text || '').toLowerCase().match(/[\p{L}]['’\p{L}]{2,27}/gu) || [];
  for (const raw of words) {
    const w = stripPossessive(raw).replace(/^['’]+|['’]+$/g, '');
    if (w.length < 4 || STOP_WORDS.has(w) || COMMON_CAPS.has(w)) continue;
    if (ignoreMeta && QUESTION_META_WORDS.has(w)) continue;
    counts.set(w, (counts.get(w) || 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => (b[1] - a[1]) || (b[0].length - a[0].length))
    .map(([w]) => w);
}

const WORD_CHAR_RE = /[\p{L}\p{N}]/u;

/** Fast whole-word (or stem) check without allocating a per-row token set across 400+ threads. */
function hayContainsWord(hay, word) {
  if (!word || word.length < 3) return false;
  let pos = hay.indexOf(word);
  while (pos >= 0) {
    const before = pos > 0 ? hay[pos - 1] : '';
    const after = pos + word.length < hay.length ? hay[pos + word.length] : '';
    const leftOk = !before || !WORD_CHAR_RE.test(before);
    // Allow plural/possessive suffix on the right (e.g. "compass" matching "compasses" or "bram" matching "bram's").
    const rightOk = !after || !WORD_CHAR_RE.test(after)
      || (after === 's' && (pos + word.length + 1 >= hay.length || !WORD_CHAR_RE.test(hay[pos + word.length + 1])))
      || (hay.slice(pos + word.length, pos + word.length + 2) === 'es' && (pos + word.length + 2 >= hay.length || !WORD_CHAR_RE.test(hay[pos + word.length + 2])));
    if (leftOk && rightOk) return true;
    pos = hay.indexOf(word, pos + 1);
  }
  return false;
}

/** Check if a search term (or its singular/plural stem) stands in `hay`. */
function hayMatchesTerm(hay, term) {
  if (!term || term.length < 3) return false;
  if (term.includes(' ')) return hay.includes(term);
  if (hayContainsWord(hay, term)) return true;
  if (term.length >= 5 && term.endsWith('ies') && hayContainsWord(hay, `${term.slice(0, -3)}y`)) return true;
  if (term.length >= 4 && term.endsWith('y') && hayContainsWord(hay, `${term.slice(0, -1)}ies`)) return true;
  if (term.length >= 5 && term.endsWith('es') && hayContainsWord(hay, term.slice(0, -2))) return true;
  if (term.length >= 5 && term.endsWith('s') && hayContainsWord(hay, term.slice(0, -1))) return true;
  return false;
}

/** Score how strongly an earlier thread matches the chosen passage AND typed question equally, with a bonus when the thread's own question or quote matches. */
function scoreThreadTopic(hay, searchTerms, promptNames, promptTerms, askHay = '') {
  let topicScore = 0;
  for (const term of searchTerms.allLower) {
    if (!hayMatchesTerm(hay, term)) continue;
    const isFocusName = promptNames.has(term) || searchTerms.focusNamesLower?.has(term);
    if (isFocusName) topicScore += 10;
    else if (searchTerms.namesLower?.has(term)) topicScore += 7;
    else if (promptTerms.has(term) || searchTerms.focusLower?.has(term)) topicScore += 6;
    else topicScore += 2;
    if (askHay && hayMatchesTerm(askHay, term)) {
      topicScore += isFocusName ? 5 : 3;
    }
  }
  return topicScore;
}

export function extractSearchTerms(passageText, precedingText = '', promptText = '', anchorQuote = '') {
  // Chosen words (anchorQuote, or the whole anchored passage when no sub-quote is given)
  // count equally with the typed prompt. Meta-words from the prompt ("passage", "speaking")
  // are filtered so they never pollute book-wide search or topic matching.
  const hasQuote = Boolean(String(anchorQuote || '').trim());
  const focus = hasQuote
    ? [promptText, anchorQuote].filter(Boolean).join('\n')
    : [promptText, passageText].filter(Boolean).join('\n');
  const combined = [focus, passageText].filter(Boolean).join('\n');
  const focusNames = extractProperNames(focus);
  const allNames = extractProperNames(combined);
  const names = [...new Set([...focusNames, ...allNames])];
  const pronounOwners = [];
  if (PRONOUN_RE.test(combined) && precedingText) {
    const nameSet = new Set(names.map((n) => n.toLowerCase()));
    const prevNames = extractProperNames(precedingText);
    for (let i = prevNames.length - 1; i >= 0 && pronounOwners.length < 4; i--) {
      const n = prevNames[i];
      if (!nameSet.has(n.toLowerCase())) {
        nameSet.add(n.toLowerCase());
        pronounOwners.push(n);
      }
    }
  }
  const promptRare = extractRareTerms(promptText, { ignoreMeta: true });
  const quoteRare = extractRareTerms(hasQuote ? anchorQuote : passageText);
  const focusRare = [...new Set([...promptRare, ...quoteRare])];
  const restRare = extractRareTerms(passageText);
  const rare = [...new Set([...focusRare, ...restRare])];

  const chosen = [];
  const seen = new Set();
  const push = (list, cap) => {
    for (const item of list) {
      if (chosen.length >= cap) break;
      const low = item.toLowerCase();
      if (seen.has(low)) continue;
      seen.add(low);
      chosen.push(item);
    }
  };
  push(names, 6);
  push(pronounOwners, 9);
  push(rare, 14);
  const focusNamesLower = new Set(focusNames.map((x) => x.toLowerCase()));
  const namesLower = new Set([...names, ...pronounOwners].map((x) => x.toLowerCase()));
  const focusLower = new Set([...focusNames, ...focusRare.slice(0, 12)].map((x) => x.toLowerCase()));
  return {
    names,
    pronounOwners,
    rare: rare.slice(0, 16),
    focusNamesLower,
    namesLower,
    focusLower,
    allLower: new Set([...names, ...pronounOwners, ...rare.slice(0, 16)].map((x) => x.toLowerCase())),
    query: chosen.join(' '),
  };
}

// ---------- Part b: Earlier questions & answers in this book (fast SQLite read!) ----------

function textCitesAfterHorizon(text, chapterIdxById, horizon, horizonBlocks) {
  if (!text) return false;
  for (const m of String(text).matchAll(TEXT_REF_IN_PROSE_RE)) {
    const refTid = m[1];
    if (!chapterIdxById.has(refTid)) continue;
    const refCIdx = chapterIdxById.get(refTid);
    if (refCIdx > horizon.chapterIdx) return true;
    if (refCIdx === horizon.chapterIdx && m[2]) {
      const refBIdx = resolveBlockIdx(horizonBlocks, refTid, `${refTid}:${m[2]}`, '');
      if (refBIdx > horizon.blockIdx) return true;
    }
  }
  return false;
}

/**
 * Load earlier threads on this book strictly <= horizon using the SQLite `summons` table
 * (scales effortlessly to 400+ earlier questions in a few milliseconds).
 *
 * Returns:
 * - `relevant`: top threads matching names/places/words or nearby (whole question + shortened answer + agent name)
 * - `otherQuestions`: remaining earlier threads by question only, newest first (empty in `quick` mode)
 */
async function loadPartB(archiveDir, {
  summonRows,
  workId,
  excludeThreadId = null,
  chapters,
  chapterIdxById,
  horizon,
  horizonChapter,
  anchorPos,
  exclusions,
  archiveMap,
  leftOutSet,
  filterPriorTurns,
  searchTerms,
  promptText = '',
  anchorText = '',
  budget,
  quick = false,
}) {
  if (budget <= 0 || leftOutSet.has('kind:earlier-questions') || !Array.isArray(summonRows) || summonRows.length === 0) {
    return { relevant: [], otherQuestions: [], chars: 0 };
  }

  const titleById = new Map(chapters.map((c) => [c.id, c.title || c.id]));
  const horizonBlocks = Array.isArray(horizonChapter?.blocks) ? horizonChapter.blocks : [];
  const horizonBlockIdxById = new Map();
  horizonBlocks.forEach((b, i) => {
    if (b?.id) horizonBlockIdxById.set(b.id, i);
  });
  const excludeLower = excludeThreadId ? String(excludeThreadId).toLowerCase() : null;
  const promptTerms = new Set(extractRareTerms(promptText, { ignoreMeta: true }));
  const promptNames = new Set(extractProperNames(promptText).map((n) => n.toLowerCase()));
  if (anchorText && (promptNames.size === 0 && (promptTerms.size === 0 || /\b(?:this|that|it|he|him|his|she|her|hers|they|them|their|there|here)\b/i.test(promptText)))) {
    for (const n of extractProperNames(anchorText)) promptNames.add(n.toLowerCase());
    if (promptTerms.size === 0) {
      for (const t of extractRareTerms(anchorText, { ignoreMeta: true }).slice(0, 6)) promptTerms.add(t);
    }
  }

  const candidates = [];
  for (const row of summonRows) {
    if (!row || !row.id) continue;
    if (excludeLower && String(row.id).toLowerCase() === excludeLower) continue;
    if (leftOutSet.has(row.id)) continue;

    const aRef = typeof row.anchor_ref === 'string' ? row.anchor_ref.trim() : '';
    if (!aRef.startsWith('t-')) continue;
    const textId = aRef.split(/[:#]/)[0];
    if (!chapterIdxById.has(textId)) continue;

    const cIdx = chapterIdxById.get(textId);
    if (cIdx > horizon.chapterIdx) continue;

    let data;
    try { data = JSON.parse(row.data_json); } catch { continue; }
    if (!data || typeof data !== 'object') continue;

    // Hard horizon: any earlier thread (Ask, Explain, Quick) whose recorded answer horizon is
    // after our current horizon counts as later and stays out.
    const recordedHorizon = data.horizon || data.explain?.horizon || null;
    if (recordedHorizon && comparePos(recordedHorizon, horizon) > 0) continue;

    let bIdx = 0;
    if (cIdx === horizon.chapterIdx) {
      if (aRef.includes(':')) {
        bIdx = horizonBlockIdxById.has(aRef)
          ? horizonBlockIdxById.get(aRef)
          : resolveBlockIdx(horizonBlocks, textId, aRef, row.anchor_quote || '');
        if (bIdx < 0 || bIdx > horizon.blockIdx) continue;
      } else if (horizon.blockIdx < horizonBlocks.length - 1) {
        const q = String(row.anchor_quote || '').replace(/\s+/g, ' ').trim().slice(0, 60);
        if (!q) continue;
        const foundIdx = horizonBlocks.slice(0, horizon.blockIdx + 1)
          .findIndex((b) => extractBlockText(b).replace(/\s+/g, ' ').includes(q));
        if (foundIdx < 0) continue;
        bIdx = foundIdx;
      } else {
        bIdx = horizon.blockIdx;
      }
    } else if (aRef.includes(':')) {
      const m = aRef.match(/(\d+)$/);
      bIdx = m ? Math.max(0, Number(m[1]) - 1) : 0;
    }

    const places = anchorPlaces({ ...data.anchor, quote: row.anchor_quote }, aRef, archiveMap);
    if (!places || places.some(({ ref, textId: chapter }) =>
      leftOutSet.has(ref) || leftOutSet.has(chapter) ||
      matchExclusion(exclusions, ref, { workId, textId: chapter || textId }, archiveMap) ||
      (ref !== aRef && textCitesAfterHorizon(ref, chapterIdxById, horizon, horizonBlocks)))) continue;

    const rawPrompt = given(String(row.prompt || data.prompt || '')).trim();
    const rawResp = Array.isArray(data.response) ? data.response.join(' ') : String(data.response || '');
    const allFollowupText = Array.isArray(data.followups)
      ? data.followups.map((f) => (f && typeof f.text === 'string' ? f.text : '')).filter(Boolean).join(' ')
      : '';
    // Keep only agent replies in the rendered answer (never mash human "More" or follow-up questions into the agent's voice).
    const agentFollowups = Array.isArray(data.turns) && data.turns.length > 2
      ? data.turns.slice(2)
          .filter((t) => t && t.by !== 'you' && t.status !== 'failed' && typeof t.text === 'string' && t.text.trim())
          .map((t) => t.text.trim())
      : (Array.isArray(data.followups)
          ? data.followups
              .filter((f) => f && f.who !== 'you' && typeof f.text === 'string' && f.text.trim())
              .map((f) => f.text.trim())
          : []);
    const answerText = firstSentences(rawResp || data.residue?.gloss || '', 240);
    if (!rawPrompt && !answerText) continue;

    // Reject if prompt, answer, or any follow-up cites a later chapter/block of this book.
    if (textCitesAfterHorizon(`${rawPrompt}\n${rawResp}\n${allFollowupText}`, chapterIdxById, horizon, horizonBlocks)) continue;

    // Distance & topical overlap scoring.
    const chapDist = Math.abs(cIdx - anchorPos.chapterIdx);
    const blockDist = chapDist === 0 ? Math.abs(bIdx - anchorPos.blockIdx) : chapDist * 100 + Math.abs(bIdx - anchorPos.blockIdx);
    const proximityScore = chapDist === 0
      ? (blockDist <= 5 ? 10 : (blockDist <= 20 ? 6 : 3))
      : (chapDist === 1 ? 2.5 : (chapDist <= 3 ? 1 : 0));

    const hay = `${rawPrompt} ${row.anchor_quote || ''} ${rawResp} ${allFollowupText}`.toLowerCase();
    const askHay = `${rawPrompt} ${row.anchor_quote || ''}`.toLowerCase();
    const topicScore = scoreThreadTopic(hay, searchTerms, promptNames, promptTerms, askHay);

    const agentId = row.agent || data.agent || 'claude';
    const agentLabel = Array.isArray(data.two) && data.two.length > 0
      ? data.two.map((a) => AGENT_DISPLAY_NAME[a] || a).join(' & ')
      : (AGENT_DISPLAY_NAME[agentId] || agentId);
    const chTitle = titleById.get(textId) || textId;
    const place = `${chTitle} · ¶${bIdx + 1}`;
    const fullResp = [rawResp, ...agentFollowups].filter(Boolean).join(' ');

    candidates.push({
      id: row.id,
      ref: aRef,
      textId,
      chapterIdx: cIdx,
      blockIdx: bIdx,
      chapDist,
      blockDist,
      date: row.date || data.date || '',
      agentId,
      agentLabel,
      kind: data.kind || 'ask',
      place,
      chTitle,
      quote: clipText(row.anchor_quote || '', 90),
      question: rawPrompt || (data.kind === 'explain' ? 'Explain this passage' : ''),
      rawAnswer: fullResp || data.residue?.gloss || '',
      answer: answerText,
      score: topicScore * 2 + proximityScore,
      topicScore,
      proximityScore,
      data,
    });
  }

  if (candidates.length === 0) return { relevant: [], otherQuestions: [], chars: 0 };

  // When privacy exclusions exist, verify selected threads' turns via existing `filterPriorTurnsForPrivacy`.
  const reading = readOnce(archiveDir);
  const verifyThreadPrivacy = async (cand) => {
    let out = cand;
    if (out.quote) {
      const checkedQuote = await pointedAtNow(archiveDir, { ref: out.ref, quote: out.quote }, reading).catch(() => ({ quote: '' }));
      out = { ...out, quote: clipText(checkedQuote?.quote || '', 90) };
    }
    if ((exclusions.items.length === 0 && (!leftOutSet || leftOutSet.size === 0)) || typeof filterPriorTurns !== 'function') return out;
    const filePath = safeResolve(archiveDir, 'summons', `${out.id}.json`);
    const full = await readJsonIfExists(filePath, null).catch(() => null);
    if (!full || !Array.isArray(full.turns) || full.turns.length === 0) return out;
    const checked = await filterPriorTurns(archiveDir, full, full.turns);
    if (checked.excludedIds.size === 0) return out;
    const safeAgent = checked.allowed.find((t) => t && t.by !== 'you' && t.status === 'done' && t.text);
    const safeHuman = checked.allowed.find((t) => t && t.by === 'you' && t.text);
    if (!safeAgent || !safeHuman) return null;
    return {
      ...out,
      question: given(safeHuman.text).trim(),
      rawAnswer: safeAgent.text,
      answer: firstSentences(safeAgent.text, SHORT_ANSWER_MAX_CHARS),
    };
  };

  // Pick relevant / nearby threads first.
  // Quick mode: match by topic FIRST (dropping zero-match noise when anything matches),
  // falling back to nearness only among equals or when nothing matches at all.
  const maxRel = quick ? QUICK_B_COUNT : MAX_RELEVANT_THREADS;
  let relPool;
  if (quick) {
    const matched = candidates.filter((c) => c.topicScore > 0);
    if (matched.length > 0) {
      relPool = matched.sort((a, b) => (b.topicScore - a.topicScore) || (a.blockDist - b.blockDist) || b.date.localeCompare(a.date) || b.id.localeCompare(a.id));
    } else {
      relPool = candidates
        .filter((c) => c.chapDist <= 1)
        .sort((a, b) => (a.blockDist - b.blockDist) || b.date.localeCompare(a.date) || b.id.localeCompare(a.id));
    }
  } else {
    relPool = [...candidates].sort((a, b) => (b.score - a.score) || (a.blockDist - b.blockDist) || b.date.localeCompare(a.date) || b.id.localeCompare(a.id));
  }

  const relevantBudget = quick ? budget : Math.round(budget * 0.72);
  const relevant = [];
  const pickedIds = new Set();
  let usedChars = 0;

  for (const rawCand of relPool) {
    if (relevant.length >= maxRel) break;
    // In full mode, require either topical overlap or proximity (or take up to 2 most recent if none match).
    if (!quick && rawCand.score <= 0 && relevant.length >= 2) break;
    const cand = await verifyThreadPrivacy(rawCand);
    if (!cand) continue;

    // The single best matching thread goes along whole (up to ~700 chars); others are shortened with " […]".
    const isBest = relevant.length === 0 && cand.topicScore > 0;
    const renderedAnswer = isBest
      ? wholeAnswer(cand.rawAnswer, BEST_ANSWER_MAX_CHARS)
      : firstSentences(cand.rawAnswer, SHORT_ANSWER_MAX_CHARS);

    const head = `[${cand.place}${cand.date ? ` · ${cand.date}` : ''} · answered by ${cand.agentLabel}]`;
    const body = [
      head,
      cand.quote ? `Passage: "${cand.quote}"` : '',
      `Question: ${cand.question}`,
      renderedAnswer ? `${cand.agentLabel}: ${renderedAnswer}` : '',
    ].filter(Boolean).join('\n');

    if (usedChars + body.length > relevantBudget && relevant.length > 0) continue;
    usedChars += body.length;
    pickedIds.add(cand.id);
    relevant.push({
      id: cand.id,
      ref: cand.id,
      anchorRef: cand.ref,
      workId,
      textId: cand.textId,
      kind: 'prior-question',
      by: cand.agentId,
      byName: cand.agentLabel,
      date: cand.date,
      place: cand.place,
      question: cand.question,
      answer: renderedAnswer,
      title: `${cand.kind === 'explain' ? 'Earlier explanation' : 'Earlier question'} (${cand.place}, ${cand.agentLabel})`,
      text: body,
    });
  }

  // Remaining earlier threads by question only, newest first (omitted in `quick` mode!).
  const otherQuestions = [];
  if (!quick) {
    const restPool = candidates
      .filter((c) => !pickedIds.has(c.id))
      .sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id));

    for (const rawCand of restPool) {
      if (otherQuestions.length >= MAX_OTHER_QUESTIONS) break;
      const cand = await verifyThreadPrivacy(rawCand);
      if (!cand) continue;
      const isGenericExplain = cand.kind === 'explain' && /^explain\s+this\s+(?:passage|page)\.?$/i.test(cand.question);
      const displayQuestion = isGenericExplain && cand.quote
        ? `Explain: "${clipText(cand.quote, 80)}"`
        : clipText(cand.question, 120);
      const line = `[${cand.date ? `${cand.date} · ` : ''}${cand.place} · ${cand.agentLabel}] ${displayQuestion}`;
      if (usedChars + line.length + 1 > budget) break;
      usedChars += line.length + 1;
      otherQuestions.push({
        id: cand.id,
        ref: cand.id,
        anchorRef: cand.ref,
        workId,
        textId: cand.textId,
        kind: 'prior-question-title',
        by: cand.agentId,
        byName: cand.agentLabel,
        date: cand.date,
        place: cand.place,
        question: displayQuestion,
        title: `Earlier question (${cand.place}, ${cand.agentLabel})`,
        text: line,
      });
    }
  }

  return { relevant, otherQuestions, chars: usedChars };
}

// ---------- Part d: Person's own marks & notes in this book, near ones first (<= horizon) ----------

async function loadPartD(archiveDir, {
  workId,
  chapters,
  chapterIdxById,
  horizon,
  horizonChapter,
  anchorPos,
  exclusions,
  archiveMap,
  leftOutSet,
  searchTerms,
  budget,
}) {
  if (budget <= 0 || leftOutSet.has('kind:notes')) return { notes: [], chars: 0 };
  const notesPath = safeResolve(archiveDir, 'notes', `${workId}.jsonl`);
  const raw = await fs.readFile(notesPath, 'utf8').catch(() => '');
  if (!raw.trim()) return { notes: [], chars: 0 };

  const titleById = new Map(chapters.map((c) => [c.id, c.title || c.id]));
  const horizonBlocks = Array.isArray(horizonChapter?.blocks) ? horizonChapter.blocks : [];
  const horizonBlockIdxById = new Map();
  horizonBlocks.forEach((b, i) => {
    if (b?.id) horizonBlockIdxById.set(b.id, i);
  });
  const horizonFnBlockById = new Map();
  for (const fn of Array.isArray(horizonChapter?.footnotes) ? horizonChapter.footnotes : []) {
    if (fn?.id && fn.block) horizonFnBlockById.set(fn.id, fn.block);
  }

  const candidates = [];
  for (const line of raw.split(/\r?\n/)) {
    if (!line.trim()) continue;
    let row;
    try { row = JSON.parse(line); } catch { continue; }
    if (!row || typeof row !== 'object') continue;

    const target = typeof row.target === 'string' && row.target.trim()
      ? row.target.trim()
      : (typeof row.block === 'string' && row.block.trim() ? row.block.trim() : '');
    const textId = (typeof row.textId === 'string' && row.textId.trim())
      || (target.startsWith('t-') ? target.split(/[:#]/)[0] : '');
    if (!textId || !chapterIdxById.has(textId)) continue;

    const cIdx = chapterIdxById.get(textId);
    if (cIdx > horizon.chapterIdx) continue;

    let bIdx = 0;
    if (cIdx === horizon.chapterIdx) {
      const resolvedTarget = horizonFnBlockById.get(target) || target;
      if (resolvedTarget && resolvedTarget.includes(':')) {
        bIdx = horizonBlockIdxById.has(resolvedTarget)
          ? horizonBlockIdxById.get(resolvedTarget)
          : resolveBlockIdx(horizonBlocks, textId, resolvedTarget, '');
        if (bIdx < 0 || bIdx > horizon.blockIdx) continue;
      } else if (horizon.blockIdx < horizonBlocks.length - 1) {
        const q = String(row.quote || '').replace(/\s+/g, ' ').trim().slice(0, 60);
        if (!q) continue;
        const foundIdx = horizonBlocks.slice(0, horizon.blockIdx + 1)
          .findIndex((b) => extractBlockText(b).replace(/\s+/g, ' ').includes(q));
        if (foundIdx < 0) continue;
        bIdx = foundIdx;
      } else {
        bIdx = horizon.blockIdx;
      }
    } else if (target && target.includes(':')) {
      const m = target.match(/(\d+)$/);
      bIdx = m ? Math.max(0, Number(m[1]) - 1) : 0;
    }

    const annRef = typeof row.id === 'string' && row.id.trim() ? row.id.trim() : target || textId;
    if (leftOutSet.has(annRef) || (target && leftOutSet.has(target)) || leftOutSet.has(textId)) continue;
    const parts = notePlace(row);
    if (parts.unplacedBlocks || parts.further?.some(({ block }) =>
      leftOutSet.has(block) || textCitesAfterHorizon(block, chapterIdxById, horizon, horizonBlocks) ||
      matchExclusion(exclusions, block, { workId, textId, kind: 'block' }, archiveMap))) continue;

    if (exclusions.items.length > 0) {
      if (matchExclusion(exclusions, annRef, { workId, textId, kind: 'note' }, archiveMap)) continue;
      if (target && matchExclusion(exclusions, target, { workId, textId, kind: 'block' }, archiveMap)) continue;
    }

    const cleanNote = given(typeof row.note === 'string' ? row.note : '').trim();
    const cleanQuote = typeof row.quote === 'string' ? row.quote.trim() : '';
    if (!cleanNote && !cleanQuote) continue;

    // Near ones first, notes with text ahead of bare marks, matching terms boosted.
    const chapDist = Math.abs(cIdx - anchorPos.chapterIdx);
    const blockDist = chapDist === 0 ? Math.abs(bIdx - anchorPos.blockIdx) : chapDist * 100 + Math.abs(bIdx - anchorPos.blockIdx);
    let score = (cleanNote ? 4 : 1) + (chapDist === 0 ? (blockDist <= 6 ? 12 : (blockDist <= 25 ? 7 : 3)) : (chapDist === 1 ? 3 : 0));
    const low = `${cleanNote} ${cleanQuote}`.toLowerCase();
    for (const term of searchTerms.allLower) {
      if (term.length >= 3 && low.includes(term)) score += 2;
    }

    candidates.push({
      id: annRef,
      ref: annRef,
      workId,
      textId,
      target: target || textId,
      chapterIdx: cIdx,
      blockIdx: bIdx,
      blockDist,
      place: `${titleById.get(textId) || textId} · ¶${bIdx + 1}`,
      hasNote: Boolean(cleanNote),
      quote: clipText(cleanQuote, 140),
      note: clipText(cleanNote, 220),
      score,
    });
  }

  candidates.sort((a, b) => (b.score - a.score) || (a.blockDist - b.blockDist));
  const picked = [];
  let chars = 0;
  for (const item of candidates) {
    if (picked.length >= MAX_BOOK_NOTES) break;
    const text = item.note
      ? (item.quote ? `On "${item.quote}": ${item.note}` : item.note)
      : `Marked: "${item.quote}"`;
    if (chars + text.length > budget && picked.length > 0) continue;
    chars += text.length;
    picked.push({
      ref: item.ref,
      target: item.target,
      workId,
      textId: item.textId,
      kind: 'note',
      hasNote: item.hasNote,
      title: `Your ${item.hasNote ? 'note' : 'mark'} (${item.place})`,
      place: item.place,
      chapterIdx: item.chapterIdx,
      blockIdx: item.blockIdx,
      text,
    });
  }
  return { notes: picked, chars };
}

// ---------- Filter current-thread prior turns against book horizon ----------

export function filterTurnsForHorizon(turns, knowsCtx) {
  const list = Array.isArray(turns) ? turns : [];
  if (list.length === 0 || !knowsCtx?.isBook || !knowsCtx.horizon) return list;
  const horizon = knowsCtx.horizon;
  const chapters = Array.isArray(knowsCtx.chapters) ? knowsCtx.chapters : [];
  const chapterIdxById = new Map(chapters.map((c, i) => [c.id, i]));
  const horizonBlocks = Array.isArray(knowsCtx.horizonChapter?.blocks) ? knowsCtx.horizonChapter.blocks : [];

  const exceeds = (pt) => {
    const th = pt?.knows?.horizon;
    if (th && Number.isInteger(th.chapterIdx) && Number.isInteger(th.blockIdx) && comparePos(th, horizon) > 0) {
      return true;
    }
    if (pt?.text && textCitesAfterHorizon(pt.text, chapterIdxById, horizon, horizonBlocks)) {
      return true;
    }
    return false;
  };

  // Mark agent turns that exceed the horizon, and also drop a preceding human question
  // whose immediately following agent reply exceeded the horizon (so a reread does not
  // re-send either half of a later-horizon exchange).
  const drop = new Set();
  for (let i = 0; i < list.length; i++) {
    const pt = list[i];
    if (!pt || typeof pt !== 'object') { drop.add(i); continue; }
    if (exceeds(pt)) {
      drop.add(i);
      if (pt.by !== 'you') {
        for (let j = i - 1; j >= 0; j--) {
          if (list[j]?.by === 'you') {
            drop.add(j);
            break;
          }
        }
      }
    }
  }
  return list.filter((_, i) => !drop.has(i));
}

// ---------- Filter agent own-memory entries against horizon ----------

export function filterMemoryForHorizon(memoryEntries, { workId, chapters, horizon, horizonChapter, thisBookOnly = false }) {
  const list = Array.isArray(memoryEntries) ? memoryEntries : [];
  if (list.length === 0 || !workId || !horizon) return list;
  const chapterIdxById = new Map(chapters.map((c, i) => [c.id, i]));
  const horizonBlocks = Array.isArray(horizonChapter?.blocks) ? horizonChapter.blocks : [];
  const horizonBlockIdxById = new Map();
  horizonBlocks.forEach((b, i) => {
    if (b?.id) horizonBlockIdxById.set(b.id, i);
  });

  const refExceedsHorizon = (ref, metaWorkId = null, metaTextId = null) => {
    const clean = typeof ref === 'string' ? ref.trim() : '';
    const tid = metaTextId || (clean.startsWith('t-') ? clean.split(/[:#]/)[0] : '');
    if (tid && chapterIdxById.has(tid)) {
      const cIdx = chapterIdxById.get(tid);
      if (cIdx > horizon.chapterIdx) return true;
      if (cIdx === horizon.chapterIdx) {
        if (clean.includes(':')) {
          const bIdx = horizonBlockIdxById.has(clean)
            ? horizonBlockIdxById.get(clean)
            : resolveBlockIdx(horizonBlocks, tid, clean, '');
          return bIdx < 0 || bIdx > horizon.blockIdx;
        }
        return horizon.blockIdx < horizonBlocks.length - 1;
      }
      return false;
    }
    const atBookEnd = horizon.chapterIdx === chapters.length - 1 && horizon.blockIdx >= horizonBlocks.length - 1;
    if ((clean === workId || metaWorkId === workId) && !atBookEnd) return true;
    return false;
  };

  return list.filter((m) => {
    if (!m || typeof m !== 'object') return false;
    if (m.about === 'you') return true;
    const evList = Array.isArray(m.evidence) ? m.evidence : [];
    const targetRef = typeof m.target === 'string' ? m.target : '';
    const touchesThisBook =
      targetRef === workId ||
      (targetRef.startsWith('t-') && chapterIdxById.has(targetRef.split(/[:#]/)[0])) ||
      evList.some((ev) => {
        const r = resolveAnchorRef(ev);
        return ev?.workId === workId || r === workId || (r.startsWith('t-') && chapterIdxById.has(r.split(/[:#]/)[0]));
      });
    if (!touchesThisBook) return !thisBookOnly;
    if (targetRef && refExceedsHorizon(targetRef)) return false;
    for (const ev of evList) {
      const r = resolveAnchorRef(ev);
      if (refExceedsHorizon(r, ev?.workId, ev?.textId)) return false;
    }
    return true;
  });
}

// ---------- Shortest true summary line ("knows: this chapter, 3 earlier questions, 2 notes") ----------

export function buildKnowsReceipt({ workId, horizon, mode, wholePage, anchorChap, anchorStartPos, anchorLeftOut = false, earlierThreads, otherQuestions, storySoFar, bookNotes, earlierHits, sizes }) {
  const items = [];
  const parts = [];

  if (anchorChap) {
    items.push({
      kind: 'chapter',
      part: 'a',
      ref: anchorChap.id,
      label: anchorChap.title || anchorChap.id,
      href: `#reader/${anchorChap.id}${anchorStartPos?.blockId ? `?at=${encodeURIComponent(anchorStartPos.blockId)}` : ''}`,
      ...(anchorLeftOut ? { leftOut: true } : {}),
    });
    const base = mode === 'quick' || wholePage ? 'this page' : 'this chapter';
    parts.push(anchorLeftOut ? `${base} (left out)` : base);
  }

  const allQuestions = [...earlierThreads, ...otherQuestions];
  if (allQuestions.length > 0) {
    for (const q of allQuestions) {
      items.push({
        kind: 'question',
        part: 'b',
        ref: q.id,
        label: clipText(q.question, 80),
        by: q.by,
        date: q.date,
        place: q.place,
        href: `#reader/${q.textId}${q.anchorRef?.includes(':') ? `?at=${encodeURIComponent(q.anchorRef)}` : ''}`,
      });
    }
    parts.push(allQuestions.length === 1 ? '1 earlier question' : `${allQuestions.length} earlier questions`);
  }

  if (storySoFar) {
    items.push({
      kind: 'story',
      part: 'c',
      ref: 'kind:story',
      label: 'The story so far',
      href: null,
    });
    parts.push('the story so far');
  }

  if (bookNotes.length > 0) {
    for (const n of bookNotes) {
      items.push({
        kind: 'note',
        part: 'd',
        ref: n.ref,
        label: n.title,
        place: n.place,
        href: `#reader/${n.textId}${n.target?.includes(':') ? `?at=${encodeURIComponent(n.target)}` : ''}`,
      });
    }
    const anyText = bookNotes.some((n) => n.hasNote);
    const word = anyText ? (bookNotes.length === 1 ? 'note' : 'notes') : (bookNotes.length === 1 ? 'mark' : 'marks');
    parts.push(`${bookNotes.length} ${word}`);
  }

  if (earlierHits.length > 0) {
    for (const h of earlierHits) {
      items.push({
        kind: 'earlier',
        part: 'e',
        ref: h.ref,
        label: h.place || h.title,
        href: `#reader/${h.textId}${h.ref?.includes(':') ? `?at=${encodeURIComponent(h.ref)}` : ''}`,
      });
    }
    parts.push(earlierHits.length === 1 ? '1 earlier passage' : `${earlierHits.length} earlier passages`);
  }

  return {
    workId,
    horizon,
    mode,
    summary: parts.join(', '),
    sizes,
    items,
  };
}

// ---------- Studio (manuscript) & Notes context helpers ----------

const PLAN_FILE_RE = /^(\d+)(?:-[^.]+)?\.md$/i;
const NOTE_LINK_RE = /\[\[([^\]#|]+)(?:#[^\]|]+)?(?:\|[^\]]+)?\]\]|\[[^\]]+\]\(([^)#\s]+)\)/g;

async function loadEarlierThreadsForRef(archiveDir, {
  summonRows,
  scopeId,
  scopeKind, // 'manuscript' | 'note'
  anchorChapterNum = null,
  linkedNoteMap = null, // Map<lowercase noteRef, { ref, relPath, title, href }>
  excludeThreadId = null,
  exclusions,
  archiveMap,
  leftOutSet,
  filterPriorTurns,
  searchTerms,
  promptText = '',
  anchorText = '',
  budget,
  quick = false,
}) {
  if (budget <= 0 || leftOutSet.has('kind:earlier-questions') || !Array.isArray(summonRows) || summonRows.length === 0) {
    return { relevant: [], otherQuestions: [], chars: 0 };
  }
  const excludeLower = excludeThreadId ? String(excludeThreadId).toLowerCase() : null;
  const promptTerms = new Set(extractRareTerms(promptText, { ignoreMeta: true }));
  const promptNames = new Set(extractProperNames(promptText).map((n) => n.toLowerCase()));
  if (anchorText && (promptNames.size === 0 && (promptTerms.size === 0 || /\b(?:this|that|it|he|him|his|she|her|hers|they|them|their|there|here)\b/i.test(promptText)))) {
    for (const n of extractProperNames(anchorText)) promptNames.add(n.toLowerCase());
    if (promptTerms.size === 0) {
      for (const t of extractRareTerms(anchorText, { ignoreMeta: true }).slice(0, 6)) promptTerms.add(t);
    }
  }
  const candidates = [];

  for (const row of summonRows) {
    if (!row || !row.id) continue;
    if (excludeLower && String(row.id).toLowerCase() === excludeLower) continue;
    if (leftOutSet.has(row.id)) continue;

    const aRef = typeof row.anchor_ref === 'string' ? row.anchor_ref.trim() : '';
    if (!aRef) continue;
    let chapNum = null;
    let chapRef = aRef;
    let isNoteThread = false;
    let noteMeta = null;

    if (scopeKind === 'manuscript') {
      if (aRef.startsWith('note:')) {
        if (!linkedNoteMap || linkedNoteMap.size === 0) continue;
        const parsed = parseLinkedNoteRef(aRef);
        if (!parsed) continue;
        if (leftOutSet.has(parsed.ref) || leftOutSet.has(aRef)) continue;
        noteMeta = linkedNoteMap.get(parsed.ref.toLowerCase()) || null;
        if (!noteMeta) continue;
        if (exclusions.items.length > 0 && matchExclusion(exclusions, parsed.ref, { kind: 'linked-note' }, archiveMap)) continue;
        isNoteThread = true;
        chapRef = parsed.ref;
      } else {
        const base = aRef.split(/[:#]/)[0];
        if (base !== scopeId && !base.startsWith(`${scopeId}/`)) continue;
        if (leftOutSet.has(base)) continue;
        chapRef = base;
        const m = /^ms-[^/]+\/(\d+)/i.exec(base);
        chapNum = m ? Number(m[1]) : null;
        if (exclusions.items.length > 0 && matchExclusion(exclusions, base, { manuscriptId: scopeId, kind: 'chapter' }, archiveMap)) continue;
      }
    } else {
      const parsedA = parseLinkedNoteRef(aRef);
      const parsedScope = parseLinkedNoteRef(scopeId);
      const matchRef = parsedA && parsedScope ? parsedA.ref.toLowerCase() === parsedScope.ref.toLowerCase() : aRef === scopeId;
      if (!matchRef) continue;
      if (exclusions.items.length > 0 && matchExclusion(exclusions, parsedA?.ref || aRef, { kind: 'linked-note' }, archiveMap)) continue;
    }

    let data;
    try { data = JSON.parse(row.data_json); } catch { continue; }
    if (!data || typeof data !== 'object') continue;

    const rawPrompt = given(String(row.prompt || data.prompt || '')).trim();
    const rawResp = Array.isArray(data.response) ? data.response.join(' ') : String(data.response || '');
    const followupText = Array.isArray(data.followups)
      ? data.followups.map((f) => (f && typeof f.text === 'string' ? f.text : '')).filter(Boolean).join(' ')
      : '';
    const rawAnswer = rawResp || data.residue?.gloss || '';
    const answerText = firstSentences(rawAnswer, SHORT_ANSWER_MAX_CHARS);
    if (!rawPrompt && !answerText) continue;

    const chapDist = isNoteThread
      ? 1
      : (scopeKind === 'manuscript' && chapNum != null && anchorChapterNum != null
          ? Math.abs(chapNum - anchorChapterNum)
          : 0);
    const proximityScore = isNoteThread
      ? 2
      : (chapDist === 0 ? 8 : (chapDist === 1 ? 3 : (chapDist <= 3 ? 1.5 : 0.5)));

    const hay = `${rawPrompt} ${row.anchor_quote || ''} ${noteMeta?.title || ''} ${rawAnswer} ${followupText}`.toLowerCase();
    const topicScore = scoreThreadTopic(hay, searchTerms, promptNames, promptTerms);

    const agentId = row.agent || data.agent || 'claude';
    const agentLabel = Array.isArray(data.two) && data.two.length > 0
      ? data.two.map((a) => AGENT_DISPLAY_NAME[a] || a).join(' & ')
      : (AGENT_DISPLAY_NAME[agentId] || agentId);
    const place = isNoteThread
      ? `Note: ${noteMeta.title}`
      : (scopeKind === 'manuscript'
          ? (chapNum != null ? `Chapter ${chapNum}` : scopeId)
          : scopeId.replace(/^note:/, ''));

    candidates.push({
      id: row.id,
      ref: aRef,
      chapRef,
      chapDist,
      isNoteThread,
      href: isNoteThread
        ? noteMeta.href
        : (scopeKind === 'manuscript' ? `#studio/${chapRef}` : null),
      date: row.date || data.date || '',
      agentId,
      agentLabel,
      place,
      rawQuote: String(row.anchor_quote || '').trim(),
      quote: clipText(row.anchor_quote || '', 90),
      question: rawPrompt,
      rawAnswer: given(rawAnswer).trim(),
      answer: answerText,
      topicScore,
      score: topicScore * 2 + proximityScore,
    });
  }

  if (candidates.length === 0) return { relevant: [], otherQuestions: [], chars: 0 };

  const reading = readOnce(archiveDir);
  const verifyThreadPrivacy = async (cand) => {
    let out = cand;
    if (out.rawQuote) {
      // Require the original note/draft anchor to remain visibly open (`how === 'open'`).
      // If it was hidden in comments (even while edited), changed away, or deleted, omit the entire thread
      // so neither its question nor its earlier answer can leak the removed or withheld words.
      const [kept] = await stillQuoted(archiveDir, [{
        claim: out.rawQuote,
        evidence: [{ ref: out.ref, quote: out.rawQuote }],
      }], reading).catch(() => [null]);
      if (!kept || !kept.evidence?.[0]?.quote) return null;
      out = { ...out, quote: clipText(kept.evidence[0].quote, 90) };
    }
    // The question and the answer may speak of other words of it than the ones you chose.
    const tells = (...said) => tellsWithheld(archiveDir, out.ref, said, reading).catch(() => true);
    if (await tells(out.question, out.rawAnswer)) return null;
    if ((exclusions.items.length === 0 && (!leftOutSet || leftOutSet.size === 0)) || typeof filterPriorTurns !== 'function') return out;
    const filePath = safeResolve(archiveDir, 'summons', `${out.id}.json`);
    const full = await readJsonIfExists(filePath, null).catch(() => null);
    if (!full || !Array.isArray(full.turns) || full.turns.length === 0) return out;
    const checked = await filterPriorTurns(archiveDir, full, full.turns);
    if (checked.excludedIds.size === 0) return out;
    const safeAgent = checked.allowed.find((t) => t && t.by !== 'you' && t.status === 'done' && t.text);
    const safeHuman = checked.allowed.find((t) => t && t.by === 'you' && t.text);
    if (!safeAgent || !safeHuman || await tells(given(safeHuman.text), given(safeAgent.text))) return null;
    return {
      ...out,
      question: given(safeHuman.text).trim(),
      rawAnswer: given(safeAgent.text).trim(),
      answer: firstSentences(given(safeAgent.text).trim(), SHORT_ANSWER_MAX_CHARS),
    };
  };

  const maxRel = quick ? QUICK_B_COUNT : MAX_RELEVANT_THREADS;
  let relPool;
  if (quick) {
    const matched = candidates.filter((c) => c.topicScore > 0);
    if (matched.length > 0) {
      relPool = matched.sort((a, b) => (b.topicScore - a.topicScore) || (a.chapDist - b.chapDist) || b.date.localeCompare(a.date) || b.id.localeCompare(a.id));
    } else {
      relPool = candidates
        .filter((c) => !c.isNoteThread && c.chapDist <= 1)
        .sort((a, b) => (a.chapDist - b.chapDist) || b.date.localeCompare(a.date) || b.id.localeCompare(a.id));
    }
  } else {
    relPool = [...candidates].sort((a, b) => (b.score - a.score) || (a.chapDist - b.chapDist) || b.date.localeCompare(a.date) || b.id.localeCompare(a.id));
  }

  const relevantBudget = quick ? budget : Math.round(budget * 0.72);
  const relevant = [];
  const pickedIds = new Set();
  let usedChars = 0;

  for (const rawCand of relPool) {
    if (relevant.length >= maxRel) break;
    if (!quick && rawCand.score <= 0 && relevant.length >= 2) break;
    const cand = await verifyThreadPrivacy(rawCand);
    if (!cand) continue;

    // Best matching thread goes whole (up to ~700 chars); others shortened with " […]".
    const isBest = relevant.length === 0 && cand.topicScore > 0;
    const renderedAnswer = isBest
      ? wholeAnswer(cand.rawAnswer, BEST_ANSWER_MAX_CHARS)
      : firstSentences(cand.rawAnswer, SHORT_ANSWER_MAX_CHARS);

    const head = `[${cand.place}${cand.date ? ` · ${cand.date}` : ''} · answered by ${cand.agentLabel}]`;
    const body = [
      head,
      cand.quote ? `Passage: "${cand.quote}"` : '',
      `Question: ${cand.question}`,
      renderedAnswer ? `${cand.agentLabel}: ${renderedAnswer}` : '',
    ].filter(Boolean).join('\n');

    if (usedChars + body.length > relevantBudget && relevant.length > 0) continue;
    usedChars += body.length;
    pickedIds.add(cand.id);
    relevant.push({
      id: cand.id,
      ref: cand.id,
      anchorRef: cand.ref,
      href: cand.href,
      kind: 'prior-question',
      by: cand.agentId,
      byName: cand.agentLabel,
      date: cand.date,
      place: cand.place,
      question: cand.question,
      answer: renderedAnswer,
      title: `Earlier question (${cand.place}, ${cand.agentLabel})`,
      text: body,
    });
  }

  const otherQuestions = [];
  if (!quick) {
    const restPool = candidates
      .filter((c) => !pickedIds.has(c.id))
      .sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id));
    for (const rawCand of restPool) {
      if (otherQuestions.length >= MAX_OTHER_QUESTIONS) break;
      const cand = await verifyThreadPrivacy(rawCand);
      if (!cand) continue;
      const line = `[${cand.date ? `${cand.date} · ` : ''}${cand.place} · ${cand.agentLabel}] ${clipText(cand.question, 120)}`;
      if (usedChars + line.length + 1 > budget) break;
      usedChars += line.length + 1;
      otherQuestions.push({
        id: cand.id,
        ref: cand.id,
        anchorRef: cand.ref,
        href: cand.href,
        kind: 'prior-question-title',
        by: cand.agentId,
        byName: cand.agentLabel,
        date: cand.date,
        place: cand.place,
        question: cand.question,
        title: `Earlier question (${cand.place}, ${cand.agentLabel})`,
        text: line,
      });
    }
  }

  return { relevant, otherQuestions, chars: usedChars };
}

async function readStudioChapterPlan(archiveDir, msId, chapterNum, budget) {
  if (!chapterNum || budget <= 100) return null;
  const info = await inspectOwnPlansDir(archiveDir, msId).catch(() => null);
  if (!info?.exists || !info.dir) return null;
  const entries = await fs.readdir(info.dir, { withFileTypes: true }).catch(() => []);
  const target = entries.find((e) => {
    if (!e.isFile()) return false;
    const m = PLAN_FILE_RE.exec(e.name);
    return m && Number(m[1]) === Number(chapterNum);
  });
  if (!target) return null;
  const full = safeResolve(info.dir, target.name);
  const raw = await fs.readFile(full, 'utf8').catch(() => '');
  const clean = given(raw).trim();
  if (!clean) return null;
  return {
    ref: `${formatChapterId(msId, chapterNum)}:plan`,
    file: target.name,
    kind: 'chapter-plan',
    title: `Plan of Chapter ${chapterNum}`,
    text: clipText(clean, budget),
  };
}

const STUDIO_STYLE_NOTE_RE = /(?:^|\/)(?:style(?:\s*sheet|\s*guide)?|voice)\.md$/i;
const STUDIO_PLOT_NOTE_RE = /(?:^|\/)(?:plot|outline|structure|synopsis|story\s*(?:arc|outline|bible|beats?))(?:\s*[-—–:]\s*[^/]*)?\.md$/i;
const STUDIO_PLOT_PROMPT_RE = /\b(?:plot|arc|outline|structure|act\s*[123]|story|consistent|consistency|contradict|continuity|hold(?:s)?\s+together|whole\s+(?:book|novel|draft))\b/i;

const MIN_NAMED_CHAPTER_SLICE = 160;

async function loadMentionedChapters(archiveDir, msId, prompt, { excludeChapterNum = null, isExcluded, leftOutSet, budget }) {
  if (!msId || !hasChapterReferenceHint(prompt) || budget < MIN_NAMED_CHAPTER_SLICE) {
    return { chapters: [], omitted: [], chars: 0 };
  }
  if (isExcluded(msId, { manuscriptId: msId, kind: 'manuscript' }) || leftOutSet?.has(msId)) {
    return { chapters: [], omitted: [], chars: 0 };
  }
  const asBook = await draftAsBook(archiveDir, msId); // a failure is the caller's to say
  const all = Array.isArray(asBook?.texts) ? asBook.texts : [];
  if (all.length === 0) return { chapters: [], omitted: [], chars: 0 };

  const wanted = parseMentionedChapters(prompt, all.length).filter((n) => n !== excludeChapterNum);
  if (wanted.length === 0) return { chapters: [], omitted: [], chars: 0 };

  const candidates = [];
  for (const n of wanted) {
    const ch = all.find((t) => t?.id === formatChapterId(msId, n)) || all[n - 1];
    if (!ch?.id) continue;
    if (leftOutSet?.has(ch.id) || isExcluded(ch.id, { manuscriptId: msId, kind: 'chapter' })) continue;
    const raw = (ch.blocks || []).map((b) => b.text).filter(Boolean).join('\n\n').trim();
    if (!raw) continue;
    candidates.push({
      n,
      ref: ch.id,
      title: ch.title ? `Chapter ${n} · ${ch.title}` : `Chapter ${n}`,
      raw,
    });
  }
  if (candidates.length === 0) return { chapters: [], omitted: [], chars: 0 };

  const maxFit = Math.max(1, Math.floor(budget / MIN_NAMED_CHAPTER_SLICE));
  const fitting = candidates.slice(0, maxFit);
  const omitted = candidates.slice(maxFit).map((c) => ({ ref: c.ref, n: c.n, title: c.title }));

  // Fair water-filling allocation: chapters that fit whole stay whole; chapters over their share
  // take their beginning and are marked `cut: true` so the prompt lists which ones were shortened.
  const alloc = new Map();
  let remaining = budget;
  let pending = [...fitting];
  while (pending.length > 0) {
    const share = Math.floor(remaining / pending.length);
    const shortOnes = pending.filter((c) => c.raw.length <= share);
    if (shortOnes.length === 0) {
      let extra = remaining - share * pending.length;
      for (const c of pending) {
        const give = share + (extra > 0 ? 1 : 0);
        if (extra > 0) extra -= 1;
        alloc.set(c.n, give);
      }
      break;
    }
    for (const c of shortOnes) {
      alloc.set(c.n, c.raw.length);
      remaining -= c.raw.length;
    }
    pending = pending.filter((c) => c.raw.length > share);
  }

  const chapters = [];
  let chars = 0;
  for (const c of fitting) {
    const cap = alloc.get(c.n) || MIN_NAMED_CHAPTER_SLICE;
    const cut = c.raw.length > cap;
    const text = cut ? clipText(c.raw, cap) : c.raw;
    chars += text.length;
    chapters.push({
      ref: c.ref,
      manuscriptId: msId,
      kind: 'chapter',
      n: c.n,
      title: c.title,
      cut,
      text,
    });
  }
  return { chapters, omitted, chars };
}

const STUDIO_PEOPLE_NOTE_RE = /(?:^|\/)(?:characters?|people|cast|persons?|protagonists?|bios?)\//i;
const STUDIO_PERSON_ASK_RE = /\b(?:what do we know about|what is known about|tell me about|who is|who was|notes?\s+(?:on|about)|everything about|details?\s+(?:on|about)|remind me about)\s+([^?!.,;\n]{2,60})/gi;
const PERSON_TRAIL_RE = /\s+\b(?:so far|in (?:this|the) (?:draft|novel|book|story|chapter)|here|now|yet|right now|at this point)\b.*$/i;
const STUDIO_BODY_SCAN_LIMIT = 60;

export function escapeRegExp(s) {
  return String(s || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function safeWordRegex(term, flags = 'iu') {
  const clean = String(term || '').trim();
  if (!clean) return null;
  try {
    const lead = /^[\p{L}\p{N}]/u.test(clean) ? '(?<![\\p{L}\\p{N}])' : '(?<!\\S)';
    const tail = /[\p{L}\p{N}]$/u.test(clean) ? '(?![\\p{L}\\p{N}])' : '(?!\\S)';
    return new RegExp(`${lead}${escapeRegExp(clean)}${tail}`, flags);
  } catch {
    return null;
  }
}

function clipAtParagraph(raw, maxChars) {
  const s = String(raw || '').replace(/\r\n/g, '\n').trim();
  const paras = s ? s.split(/\n\s*\n+/).map((p) => p.trim()).filter(Boolean) : [];
  if (s.length <= maxChars) {
    return { text: s, cut: false, shownChars: s.length, totalChars: s.length, shownParas: paras.length, totalParas: paras.length };
  }
  const kept = [];
  let len = 0;
  for (const p of paras) {
    const add = (kept.length ? 2 : 0) + p.length;
    if (len + add > maxChars) break;
    kept.push(p);
    len += add;
  }
  if (kept.length > 0) {
    const text = kept.join('\n\n');
    return { text, cut: true, shownChars: text.length, totalChars: s.length, shownParas: kept.length, totalParas: paras.length };
  }
  // Single paragraph longer than maxChars: break at sentence boundary, then word boundary.
  const slice = s.slice(0, Math.max(80, maxChars - 1));
  const sentIdx = Math.max(slice.lastIndexOf('. '), slice.lastIndexOf('! '), slice.lastIndexOf('? '));
  const cutAt = sentIdx >= Math.floor(maxChars * 0.5)
    ? sentIdx + 1
    : (slice.lastIndexOf(' ') >= Math.floor(maxChars * 0.5) ? slice.lastIndexOf(' ') : slice.length);
  const text = `${s.slice(0, cutAt).trimEnd()}…`;
  return { text, cut: true, shownChars: text.length, totalChars: s.length, shownParas: 1, totalParas: Math.max(1, paras.length) };
}

function extractPersonQueries(promptStr) {
  const src = String(promptStr || '');
  const found = [];
  const seen = new Set();
  const add = (raw) => {
    const clean = String(raw || '').replace(PERSON_TRAIL_RE, '').replace(/^["'“”‘’]+|["'“”‘’]+$/g, '').trim();
    if (!clean || clean.length < 2 || clean.length > 48) return;
    if (/^(?:this|that|it|them|they|he|him|she|her|here|the plot|the story|the book|the novel|the draft|chapter\s+\d+)$/i.test(clean)) return;
    const low = clean.toLowerCase();
    if (seen.has(low)) return;
    seen.add(low);
    found.push(clean);
  };
  STUDIO_PERSON_ASK_RE.lastIndex = 0;
  for (const m of src.matchAll(STUDIO_PERSON_ASK_RE)) {
    const phrase = (m[1] || '').trim();
    add(phrase);
    for (const rawPart of phrase.split(/\s+/)) {
      const part = rawPart.replace(/^[\s"'“”‘’*_~`()[\]{}:;,.!?]+|[\s"'“”‘’*_~`()[\]{}:;,.!?]+$/g, '');
      if (part.length >= 3 && !isEverydayNoteTitle(part, { isPerson: true }) && !COMMON_CAPS.has(part.toLowerCase())) {
        add(part);
      }
    }
  }
  return found;
}

function excerptAroundTerms(raw, terms, maxChars) {
  const clean = String(raw || '').replace(/\r\n/g, '\n').trim();
  if (clean.length <= maxChars) return clean;
  const paras = clean.split(/\n\s*\n+/).map((p) => p.trim()).filter(Boolean);
  if (!terms.length || paras.length <= 1) return clipAtParagraph(clean, maxChars).text;
  const regexes = terms.map((t) => safeWordRegex(t, 'iu')).filter(Boolean);
  if (!regexes.length) return clipAtParagraph(clean, maxChars).text;
  const hitIndices = [];
  for (let i = 0; i < paras.length; i++) {
    if (regexes.some((re) => re.test(paras[i]))) hitIndices.push(i);
  }
  if (!hitIndices.length) return clipAtParagraph(clean, maxChars).text;
  const picked = new Set();
  for (const hi of hitIndices) {
    picked.add(hi);
    if (hi > 0 && /^#{1,4}\s/.test(paras[hi - 1])) picked.add(hi - 1);
    if (hi + 1 < paras.length && /^#{1,4}\s/.test(paras[hi])) picked.add(hi + 1);
  }
  const ordered = [...picked].sort((a, b) => a - b);
  const out = [];
  let used = 0;
  for (const idx of ordered) {
    const p = paras[idx];
    const add = (out.length ? 2 : 0) + p.length;
    if (used + add > maxChars && out.length > 0) break;
    out.push(p.length > maxChars ? clipAtParagraph(p, maxChars).text : p);
    used += add;
  }
  return out.join('\n\n') || clipAtParagraph(clean, maxChars).text;
}

function textHasLabel(hay, label, opts) {
  return textMentionsNoteTitle(hay, label, opts);
}

/** What the line of what an agent was given says when something could not be gathered. */
const couldNotRead = (unread) => `${[...unread].sort().reverse().join(' and ')} could not be read this time`;

async function loadStudioNamedNotes(archiveDir, { texts, prompt = '', novelFolders = [], wantPlot = false, includeStyle = true, excludeNoteRel = null, exclusions, archiveMap, leftOutSet, budget }) {
  if (budget <= 120 || leftOutSet.has('kind:notes')) return { notes: [], chars: 0 };
  const rawTargets = [];
  const seenTarget = new Set();
  for (const src of texts) {
    if (!src) continue;
    NOTE_LINK_RE.lastIndex = 0;
    for (const m of String(src).matchAll(NOTE_LINK_RE)) {
      let target = (m[1] || m[2] || '').trim();
      if (!target || /^https?:\/\//i.test(target) || target.startsWith('#')) continue;
      try { target = decodeURIComponent(target); } catch {}
      const low = target.toLowerCase();
      if (seenTarget.has(low)) continue;
      seenTarget.add(low);
      rawTargets.push(target);
      if (rawTargets.length >= 12) break;
    }
  }

  const folders = Array.isArray(novelFolders) ? novelFolders.filter(Boolean) : [];
  if (rawTargets.length === 0 && folders.length === 0) return { notes: [], chars: 0 };

  const joinedText = texts.filter(Boolean).join('\n');
  const promptStr = String(prompt || '');
  const personQueries = extractPersonQueries(promptStr);
  const personRegexes = personQueries.map((q) => safeWordRegex(q, 'iu')).filter(Boolean);
  const excludeLower = excludeNoteRel ? String(excludeNoteRel).toLowerCase() : null;

  const mayAsk = await notesThatMayBeAsked(archiveDir, exclusions, archiveMap);
  let unread = false;

  // Resolve wikilinks AND living-core project notes whose title/stem/aliases/headings/body match the prompt or chapter text (never old paper!).
  const { resolvedEntries, personBodyCandidates, bodyScanTotal } = await withArchiveIndex(archiveDir, async (idx) => {
    await idx.sync();
    if (!idx.db) {
      unread = true;
      return { resolvedEntries: [], personBodyCandidates: [], bodyScanTotal: 0 };
    }
    const rows = idx.db.prepare('SELECT rel_path, file_name, title, aliases_json, headings_json FROM linked_notes').all();
    const byKey = new Map();
    for (const r of rows) {
      const rel = String(r.rel_path || '');
      const stem = String(r.file_name || '').replace(/\.[^.]+$/, '');
      for (const k of [rel, rel.replace(/\.[^.]+$/, ''), stem, r.title || '']) {
        const low = k.trim().toLowerCase();
        if (low && !byKey.has(low)) byKey.set(low, rel);
      }
    }
    const ranked = new Map(); // rel -> { prio, bodyMatch, hits }
    const addRel = (rel, prio, bodyMatch = false, hits = 0) => {
      if (!rel || (excludeLower && rel.toLowerCase() === excludeLower)) return;
      if (folders.length && isOldPaper(rel, folders)) return;
      const cur = ranked.get(rel);
      if (!cur || prio < cur.prio || (prio === cur.prio && hits > cur.hits)) {
        ranked.set(rel, { prio, bodyMatch: bodyMatch && (!cur || cur.bodyMatch), hits });
      }
    };

    for (const t of rawTargets) {
      const rel = byKey.get(t.toLowerCase()) || byKey.get(t.replace(/\.md$/i, '').toLowerCase());
      if (rel) addRel(rel, 1, false, 0);
    }

    const bodyScanPool = [];
    if (folders.length > 0) {
      for (const r of rows) {
        const rel = String(r.rel_path || '');
        if (!inFolders(rel, folders) || isOldPaper(rel, folders)) continue;
        if (excludeLower && rel.toLowerCase() === excludeLower) continue;
        // Before anything is ranked, counted or cut: a closed or left-out note is no note here.
        if (leftOutSet.has(`note:${rel}`) || !mayAsk(rel)) continue;
        const isPersonFolder = STUDIO_PEOPLE_NOTE_RE.test(rel);
        const stem = String(r.file_name || '').replace(/\.[^.]+$/, '');
        const title = String(r.title || '').trim();
        let aliases = [];
        try {
          const parsed = JSON.parse(r.aliases_json || '[]');
          if (Array.isArray(parsed)) aliases = parsed.map((a) => String(a || '').trim()).filter((a) => a.length >= 3);
        } catch {}
        const baseLabels = [title, stem, ...aliases].filter((s) => s && s.length >= 3);
        const looksLikePersonName = baseLabels.some((s) => /^[A-Z][\p{L}'’-]+(?:\s+[A-Z][\p{L}'’-]+){1,2}$/u.test(s));
        const isPerson = isPersonFolder || looksLikePersonName;
        const extraParts = isPerson
          ? baseLabels
              .flatMap((s) => s.split(/\s+/))
              .filter((s) => s && s.length >= 3 && !isEverydayNoteTitle(s, { isPerson: true }) && !COMMON_CAPS.has(s.toLowerCase()))
          : [];
        const labels = [...new Set([...baseLabels, ...extraParts])];
        if (promptStr && labels.some((lbl) => textHasLabel(promptStr, lbl, { isPerson }))) {
          addRel(rel, 0, false, 10);
          continue;
        }
        if (personRegexes.length > 0) {
          let headingsText = '';
          try {
            const hs = JSON.parse(r.headings_json || '[]');
            if (Array.isArray(hs)) headingsText = hs.map((h) => (typeof h === 'string' ? h : (h?.text || h?.title || ''))).join('\n');
          } catch {}
          if (headingsText && personRegexes.some((re) => re.test(headingsText))) {
            addRel(rel, 0.5, true, 5);
            continue;
          }
          bodyScanPool.push(rel);
        }
        if (wantPlot && STUDIO_PLOT_NOTE_RE.test(rel)) {
          addRel(rel, 2, false, 0);
        } else if (includeStyle && STUDIO_STYLE_NOTE_RE.test(rel)) {
          addRel(rel, 3, false, 0);
        } else if (joinedText && baseLabels.some((lbl) => textHasLabel(joinedText, lbl, { isPerson }))) {
          addRel(rel, 4, false, 0);
        }
      }
    }

    bodyScanPool.sort((a, b) => compareNoteOrder(a, b, folders));
    return {
      resolvedEntries: [...ranked.entries()]
        .sort((a, b) => (a[1].prio - b[1].prio) || (b[1].hits - a[1].hits) || compareNoteOrder(a[0], b[0], folders))
        .map(([rel, info]) => ({ rel, prio: info.prio, bodyMatch: info.bodyMatch, hits: info.hits })),
      personBodyCandidates: bodyScanPool.slice(0, STUDIO_BODY_SCAN_LIMIT),
      bodyScanTotal: bodyScanPool.length,
    };
  });

  // For person queries ("what do we know about <person>"), also scan open body text of living notes
  // in the draft's folder (always through `readAllowedLinkedNote` so private/withheld text stays out).
  const loadedCache = new Map();
  const loadNote = async (rel) => {
    if (!loadedCache.has(rel)) {
      const noteRef = `note:${rel}`;
      if (leftOutSet.has(noteRef)) {
        loadedCache.set(rel, null);
      } else {
        loadedCache.set(rel, await readAllowedLinkedNote(archiveDir, noteRef, exclusions, archiveMap).catch(() => {
          unread = true;
          return null;
        }));
      }
    }
    return loadedCache.get(rel);
  };

  const finalEntries = [...resolvedEntries];
  if (personRegexes.length > 0 && personBodyCandidates.length > 0) {
    const existingSet = new Set(finalEntries.filter((e) => e.prio <= 1.5).map((e) => e.rel));
    const bodyHits = [];
    for (const rel of personBodyCandidates) {
      if (existingSet.has(rel)) continue;
      const loaded = await loadNote(rel);
      const body = loaded?.note?.content?.trim() || '';
      if (!body) continue;
      let hits = 0;
      for (const re of personRegexes) {
        try {
          const gRe = new RegExp(re.source, 'giu');
          hits += (body.match(gRe) || []).length;
        } catch {}
      }
      if (hits > 0) {
        bodyHits.push({ rel, prio: 1.5, bodyMatch: true, hits });
      }
    }
    if (bodyHits.length > 0) {
      const byRel = new Map(finalEntries.map((e) => [e.rel, e]));
      for (const bh of bodyHits) {
        const cur = byRel.get(bh.rel);
        if (!cur || bh.prio < cur.prio) byRel.set(bh.rel, bh);
      }
      finalEntries.length = 0;
      finalEntries.push(
        ...[...byRel.values()].sort((a, b) => (a.prio - b.prio) || (b.hits - a.hits) || compareNoteOrder(a.rel, b.rel, folders))
      );
    }
  }

  const maxNotes = personQueries.length > 0 ? 6 : 4;
  const notes = [];
  let chars = 0;
  for (const { rel, bodyMatch } of finalEntries) {
    if (notes.length >= maxNotes) break;
    const loaded = await loadNote(rel);
    if (!loaded?.note?.content?.trim()) continue;
    const sliceCap = Math.min(personQueries.length > 0 ? 1500 : 1200, budget - chars);
    const text = bodyMatch && personQueries.length > 0
      ? excerptAroundTerms(loaded.note.content.trim(), personQueries, sliceCap)
      : clipAtParagraph(loaded.note.content.trim(), sliceCap).text;
    if (!text) break;
    chars += text.length;
    notes.push({
      ref: loaded.note.ref,
      kind: 'linked-note',
      title: loaded.note.displayTitle || rel,
      href: `#human-memory/n/${rel.split('/').map(encodeURIComponent).join('/')}`,
      text,
    });
    if (chars >= budget - 120) break;
  }
  const notesSearchPartial = personRegexes.length > 0 && bodyScanTotal > personBodyCandidates.length
    ? { searched: personBodyCandidates.length, total: bodyScanTotal }
    : null;
  return { notes, chars, notesSearchPartial, unread };
}

async function loadStudioRejectedChanges(archiveDir, { msId, chapNum, chapterId, leftOutSet, budget }) {
  if (!chapNum || !chapterId || budget <= 120) return { items: [], chars: 0 };
  const list = await safeRejectedForChapter(archiveDir, msId, chapNum, {
    max: 4,
    includeAsked: true,
    leftOutSet,
  }).catch(() => []);
  const items = [];
  let chars = 0;
  for (const it of list) {
    if (chars + it.text.length > budget && items.length > 0) break;
    chars += it.text.length;
    items.push(it);
  }
  return { items, chars };
}

// ---------- Main unified context gatherer ----------

/**
 * Single context gatherer for Alexandria questions.
 *
 * Supported modes in PR 1 (Reader):
 * - `'explain'`: Reader Explain (parts a -> b -> c -> d -> e, strict horizon, MCP off)
 * - `'ask'` / `'reply'`: Reader Ask & follow-ups on a book (parts a -> b -> c -> d -> e, strict horizon),
 *   plus linked-note (`note:`) passthrough until Notes/Studio callers move over in PR 2
 * - `'quick'`: Quick question (ONLY part a, the current thread, and the 2 nearest of part b)
 *
 * Returns a rich structured context object including `contextItems` (for `previewOutbound` &
 * `recordOutbound`), `knows` (structured receipt with summary, sizes, and items), and `sizes`.
 */
export async function gatherContext(
  archiveDir,
  {
    mode = 'ask',
    anchor = null,
    prompt = '',
    explain = null,
    thread = null,
    horizonHint = null,
    blind = false,
    filterPriorTurns = null,
    budget = null,
  } = {}
) {
  const t0 = performance.now();
  const resolvedArchiveDir = path.resolve(archiveDir);
  return withPrivacyReadScope(resolvedArchiveDir, async () => {
  const cleanMode = String(mode || 'ask').trim().toLowerCase();
  const isQuick = cleanMode === 'quick';
  const isExplain = cleanMode === 'explain';
  const explainSpec = isExplain ? normalizeExplainInput(explain || true, thread, prompt) : null;
  const maxTotalChars = Number.isInteger(budget) && budget > 0
    ? budget
    : (isQuick ? QUICK_MAX_CHARS : KNOWS_MAX_CHARS);

  const anchorRef = resolveAnchorRef(anchor);

  // Linked-note anchor (Ask in Notes): part a (note text) + part b (earlier questions on this note).
  if (anchorRef.startsWith('note:')) {
    if (isExplain) throw httpError(400, 'Explain works on a passage of a book.');
    try {
      const exclusions = await exclusionsForAgents(resolvedArchiveDir);
      const archiveMap = exclusions.items.length > 0 ? await loadArchiveExclusionMap(resolvedArchiveDir) : null;
      const loadedNote = await readAllowedLinkedNote(resolvedArchiveDir, anchorRef, exclusions, archiveMap);
      if (loadedNote.note && loadedNote.note.content.trim()) {
        const ownerNovel = await novelOfNote(resolvedArchiveDir, loadedNote.note.path).then((r) => r?.novel || null).catch(() => null);
        const ownerWorkId = ownerNovel?.id || null;
        const leftOutDoc = ownerWorkId
          ? await readBookLeftOut(resolvedArchiveDir, ownerWorkId).catch(() => ({ leftOut: [] }))
          : { leftOut: [] };
        const leftOutSet = new Set(leftOutDoc.leftOut.map((x) => x.ref));
        const noteSelfOut = Boolean(ownerWorkId && leftOutSet.has(loadedNote.note.ref));
        const notesKindOut = Boolean(ownerWorkId && leftOutSet.has('kind:notes'));
        const anchorLeftOut = noteSelfOut || notesKindOut;
        const anchorLeftOutItem = anchorLeftOut
          ? {
              workId: ownerWorkId,
              ref: noteSelfOut ? loadedNote.note.ref : 'kind:notes',
              kind: noteSelfOut ? 'note' : 'notes',
              label: noteSelfOut ? loadedNote.note.displayTitle : 'Notes',
            }
          : null;

        const hasCustomBudget = Number.isInteger(budget) && budget > 0;
        const aCap = isQuick
          ? QUICK_A_CAP
          : (hasCustomBudget ? Math.max(SHARE_A_CORE, maxTotalChars - SHARE_B) : LONG_NOTE_CAP);
        const noteBudgetTotal = isQuick ? maxTotalChars : Math.max(maxTotalChars, aCap + SHARE_B);
        const clippedRes = anchorLeftOut
          ? { text: '', cut: false, shownChars: 0, totalChars: 0, shownParas: 0, totalParas: 0 }
          : clipAtParagraph(loadedNote.note.content, aCap);
        const clipped = clippedRes.text;
        const noteCut = clippedRes.cut
          ? {
              cut: true,
              ref: loadedNote.note.ref,
              shownChars: clippedRes.shownChars,
              totalChars: clippedRes.totalChars,
              shownParas: clippedRes.shownParas,
              totalParas: clippedRes.totalParas,
            }
          : null;
        const noteBlocks = anchorLeftOut
          ? []
          : [{
              ref: loadedNote.note.ref,
              kind: 'linked-note',
              title: loadedNote.note.displayTitle,
              isAnchored: true,
              text: clipped,
            }];
        const summonRows = (!blind && !anchorLeftOut)
          ? await withArchiveIndex(resolvedArchiveDir, async (idx) => {
              await idx.sync();
              return idx.db
                ? idx.db.prepare('SELECT id, date, agent, surface, anchor_ref, anchor_quote, prompt, data_json FROM summons WHERE anchor_ref = ? ORDER BY date DESC, id DESC').all(anchorRef)
                : [];
            })
          : [];

        const noteQuote = (!anchorLeftOut && typeof anchor?.quote === 'string') ? anchor.quote.trim() : '';
        const searchTerms = extractSearchTerms(isQuick && noteQuote ? '' : clipped.slice(0, 1200), '', prompt, noteQuote);
        const bBudget = isQuick
          ? Math.min(QUICK_B_CAP, Math.max(0, noteBudgetTotal - clipped.length))
          : Math.min(CAP_B, Math.max(0, noteBudgetTotal - clipped.length));
        const partB = anchorLeftOut
          ? { relevant: [], otherQuestions: [], chars: 0 }
          : await loadEarlierThreadsForRef(resolvedArchiveDir, {
              summonRows,
              scopeId: anchorRef,
              scopeKind: 'note',
              excludeThreadId: thread?.id || null,
              exclusions,
              archiveMap,
              leftOutSet,
              filterPriorTurns,
              searchTerms,
              promptText: prompt,
              anchorText: noteQuote || clipped.slice(0, 600),
              budget: bBudget,
              quick: isQuick,
            });
        const allQ = [...partB.relevant, ...partB.otherQuestions];
        let namedNotes = [];
        let notesSearchPartial = null;
        let mentionedChapters = [];
        let omittedChapters = [];
        const unread = new Set();
        let fChars = 0;
        if (!isQuick) {
          const fRoom = Math.max(0, noteBudgetTotal - clipped.length - partB.chars);
          const noteIsExcluded = (ref, meta = {}) => (
            exclusions.items.length > 0 && Boolean(matchExclusion(exclusions, ref, meta, archiveMap))
          );
          if (ownerWorkId && fRoom >= MIN_NAMED_CHAPTER_SLICE) {
            const resChaps = await loadMentionedChapters(resolvedArchiveDir, ownerWorkId, prompt, {
              isExcluded: noteIsExcluded,
              leftOutSet,
              budget: Math.min(3600, fRoom),
            }).catch(() => {
              unread.add('chapters');
              return { chapters: [], omitted: [], chars: 0 };
            });
            mentionedChapters = resChaps.chapters;
            omittedChapters = resChaps.omitted;
            fChars += resChaps.chars;
          }
          const notesRoom = Math.max(0, fRoom - fChars);
          if (notesRoom > 200) {
            const resNotes = await loadStudioNamedNotes(resolvedArchiveDir, {
              texts: anchorLeftOut ? [prompt] : [clipped, prompt],
              prompt,
              novelFolders: ownerNovel?.folders || [],
              wantPlot: STUDIO_PLOT_PROMPT_RE.test(prompt),
              includeStyle: !anchorLeftOut,
              excludeNoteRel: loadedNote.note.path,
              exclusions,
              archiveMap,
              leftOutSet,
              budget: Math.min(2400, notesRoom),
            }).catch(() => ({ notes: [], chars: 0, notesSearchPartial: null, unread: true }));
            if (resNotes.unread) unread.add('notes');
            namedNotes = resNotes.notes;
            notesSearchPartial = resNotes.notesSearchPartial || null;
            fChars += resNotes.chars;
          }
        }
        const sizes = { a: clipped.length, b: partB.chars, c: 0, d: fChars, e: 0, total: clipped.length + partB.chars + fChars };
        const receiptParts = [anchorLeftOut ? 'this note (left out)' : 'this note'];
        const receiptItems = [
          {
            kind: 'note',
            part: 'a',
            ref: loadedNote.note.ref,
            label: loadedNote.note.displayTitle,
            href: null,
            ...(anchorLeftOut ? { leftOut: true } : {}),
          },
        ];
        if (allQ.length > 0) {
          receiptParts.push(allQ.length === 1 ? '1 earlier question' : `${allQ.length} earlier questions`);
          for (const q of allQ) receiptItems.push({ kind: 'question', part: 'b', ref: q.id, label: clipText(q.question, 80), by: q.by, date: q.date, href: null });
        }
        if (mentionedChapters.length > 0) {
          receiptParts.push(mentionedChapters.length === 1 ? '1 chapter' : `${mentionedChapters.length} chapters`);
          for (const ch of mentionedChapters) receiptItems.push({ kind: 'chapter', part: 'f', ref: ch.ref, label: ch.cut ? `${ch.title} (beginning)` : ch.title, href: `#studio/${ch.ref}` });
        }
        if (namedNotes.length > 0) {
          receiptParts.push(namedNotes.length === 1 ? '1 linked note' : `${namedNotes.length} linked notes`);
          for (const n of namedNotes) receiptItems.push({ kind: 'note', part: 'f', ref: n.ref, label: n.title, href: n.href });
        }
        if (unread.size > 0) receiptParts.push(couldNotRead(unread));
        const knows = (ownerWorkId || receiptParts.length > 1)
          ? { workId: ownerWorkId, horizon: null, mode: cleanMode, summary: receiptParts.join(', '), sizes, items: receiptItems }
          : null;
        const anchorOnlyLeftOut = anchorLeftOut && mentionedChapters.length === 0 && namedNotes.length === 0;
        return {
          isBook: false,
          isNote: true,
          mode: cleanMode,
          workId: ownerWorkId,
          title: loadedNote.note.displayTitle,
          blocks: noteBlocks,
          ...(noteCut ? { noteCut } : {}),
          earlierThreads: partB.relevant,
          otherQuestions: partB.otherQuestions,
          namedNotes,
          ...(notesSearchPartial ? { notesSearchPartial } : {}),
          mentionedChapters,
          omittedChapters,
          contextItems: [...noteBlocks, ...partB.relevant, ...partB.otherQuestions, ...mentionedChapters, ...namedNotes],
          sizes,
          knows,
          anchorLeftOut,
          anchorOnlyLeftOut,
          anchorLeftOutItem,
          leftOutRefs: [...leftOutSet],
          gatherMs: Math.round((performance.now() - t0) * 10) / 10,
        };
      }
    } catch {}
    return {
      isBook: false,
      mode: cleanMode,
      workId: null,
      title: null,
      blocks: [],
      contextItems: [],
      sizes: { a: 0, b: 0, c: 0, d: 0, e: 0, total: 0 },
      knows: null,
      leftOutRefs: [],
      gatherMs: Math.round((performance.now() - t0) * 10) / 10,
    };
  }

  // Manuscript anchor (Studio Ask / Quick): part a (draftNear), part b (earlier questions in this manuscript),
  // and part f (chapter plan + named notes; omitted in quick mode).
  const msAnchorRaw = [anchor?.textId, anchor?.block, anchorRef].find((x) => typeof x === 'string' && /^ms-[a-z0-9._-]+/i.test(x.trim()));
  if (msAnchorRaw) {
    if (isExplain) throw httpError(400, 'Explain works on a passage of a book.');
    const cleanMsRef = msAnchorRaw.trim();
    const baseMsRef = cleanMsRef.split(/[:#]/)[0];
    const [msId, chapPart] = baseMsRef.split('/');
    const chapNum = chapPart && /^\d+$/.test(chapPart) ? Number(chapPart) : null;
    const chapterId = chapNum != null ? formatChapterId(msId, chapNum) : null;

    const [exclusions, leftOutDoc] = await Promise.all([
      exclusionsForAgents(resolvedArchiveDir),
      readBookLeftOut(resolvedArchiveDir, msId),
    ]);
    const archiveMap = exclusions.items.length > 0 ? await loadArchiveExclusionMap(resolvedArchiveDir) : null;
    const leftOutSet = new Set(leftOutDoc.leftOut.map((x) => x.ref));
    const isMsExcluded = (ref, meta = {}) => (
      exclusions.items.length > 0 && Boolean(matchExclusion(exclusions, ref, { manuscriptId: msId, ...meta }, archiveMap))
    );

    if (isMsExcluded(msId, { kind: 'manuscript' }) || (chapterId && isMsExcluded(chapterId, { kind: 'chapter' }))) {
      return {
        isBook: false,
        isManuscript: true,
        mode: cleanMode,
        workId: msId,
        manuscriptId: msId,
        title: msId,
        blocks: [],
        contextItems: [],
        earlierThreads: [],
        otherQuestions: [],
        chapterPlan: null,
        namedNotes: [],
        sizes: { a: 0, b: 0, c: 0, d: 0, e: 0, total: 0 },
        knows: null,
        leftOutRefs: [...leftOutSet],
        gatherMs: Math.round((performance.now() - t0) * 10) / 10,
      };
    }

    const aBudget = isQuick ? QUICK_A_CAP : SHARE_A_CORE;
    const msLeftOut = leftOutSet.has(msId);
    if (msLeftOut) {
      const msMeta = await readJsonIfExists(safeResolve(resolvedArchiveDir, 'manuscripts', msId, 'manuscript.json'), null).catch(() => null);
      const msTitle = given(msMeta?.title || '').trim() || msId;
      return {
        isBook: false,
        isManuscript: true,
        mode: cleanMode,
        workId: msId,
        manuscriptId: msId,
        title: msTitle,
        blocks: [],
        earlierThreads: [],
        otherQuestions: [],
        chapterPlan: null,
        mentionedChapters: [],
        omittedChapters: [],
        namedNotes: [],
        rejectedChanges: [],
        contextItems: [],
        searchTerms: { names: [], pronounOwners: [], rare: [], allLower: new Set(), query: '' },
        anchorRef: chapterId || msId,
        sizes: { a: 0, b: 0, c: 0, d: 0, e: 0, total: 0 },
        knows: null,
        anchorLeftOut: true,
        anchorOnlyLeftOut: true,
        anchorLeftOutItem: { workId: msId, ref: msId, kind: 'manuscript', label: msTitle },
        leftOutRefs: [...leftOutSet],
        gatherMs: Math.round((performance.now() - t0) * 10) / 10,
      };
    }

    let anchorLeftOut = Boolean(chapterId ? leftOutSet.has(chapterId) : false);
    let allMsChaptersLeftOut = false;
    let firstLeftOutChapter = null;
    let aChars = 0;
    let msBlocks = [];
    let draftTitle = chapterId || msId;
    if (chapterId) {
      const nearBlocks = await draftNear(
        resolvedArchiveDir,
        { ref: cleanMsRef.includes(':') ? cleanMsRef : chapterId, quote: typeof anchor?.quote === 'string' ? anchor.quote : '' },
        (ref, meta) => isMsExcluded(ref, meta) || leftOutSet.has(ref) || leftOutSet.has(msId),
        (p) => {
          if (aChars + p.whole.length > aBudget && aChars > 0) return false;
          aChars += p.whole.length;
          return true;
        },
      );
      msBlocks = nearBlocks.map((p) => ({
        ref: p.ref,
        manuscriptId: msId,
        kind: 'chapter',
        title: p.title || chapterId || msId,
        isAnchored: true,
        text: p.whole,
      }));
      if (msBlocks[0]?.title) {
        draftTitle = msBlocks[0].title;
      } else {
        const msMeta = await readJsonIfExists(safeResolve(resolvedArchiveDir, 'manuscripts', msId, 'manuscript.json'), null).catch(() => null);
        const chapMeta = Array.isArray(msMeta?.chapters) ? msMeta.chapters.find((c) => Number(c?.n) === chapNum) : null;
        draftTitle = given(chapMeta?.title || '').trim() || `Chapter ${chapNum}`;
      }
    } else {
      // Whole-manuscript anchor: provide open premise, synopsis, and chapter summary list so whole-book questions have real grounding.
      const msMeta = await readJsonIfExists(safeResolve(resolvedArchiveDir, 'manuscripts', msId, 'manuscript.json'), null);
      if (msMeta && typeof msMeta === 'object') {
        draftTitle = given(msMeta.title || '').trim() || msId;
        const allChs = Array.isArray(msMeta.chapters) ? msMeta.chapters : [];
        const openChs = allChs.filter((ch) => {
          const chRef = ch?.id || (Number.isInteger(ch?.n) ? `${msId}/${String(ch.n).padStart(2, '0')}` : '');
          return chRef && !isMsExcluded(chRef, { kind: 'chapter' });
        });
        const leftOutChs = openChs.filter((ch) => {
          const chRef = ch?.id || (Number.isInteger(ch?.n) ? `${msId}/${String(ch.n).padStart(2, '0')}` : '');
          return leftOutSet.has(chRef);
        });
        if (openChs.length > 0 && leftOutChs.length === openChs.length) {
          allMsChaptersLeftOut = true;
          anchorLeftOut = true;
          const firstCh = leftOutChs[0];
          const firstRef = firstCh.id || `${msId}/${String(firstCh.n).padStart(2, '0')}`;
          firstLeftOutChapter = { workId: msId, ref: firstRef, kind: 'chapter', label: given(firstCh.title || '').trim() || `Chapter ${firstCh.n}` };
        }
        if (!anchorLeftOut) {
          const overviewParts = [];
          const premise = given(msMeta.premise || '').trim();
          const synopsis = given(msMeta.synopsis || '').trim();
          if (premise) overviewParts.push(`Premise: ${premise}`);
          if (synopsis) overviewParts.push(`Synopsis: ${synopsis}`);
          const chapLines = [];
          for (const ch of allChs) {
            const chRef = ch?.id || (Number.isInteger(ch?.n) ? formatChapterId(msId, ch.n) : '');
            if (!chRef || isMsExcluded(chRef, { kind: 'chapter' }) || leftOutSet.has(chRef)) continue;
            const chTitle = given(ch.title || '').trim();
            const chSum = given(ch.summary || '').trim();
            chapLines.push(`- [${chRef}] ${ch.n}. ${chTitle}${chSum ? `: ${clipText(chSum, 160)}` : ''}`);
          }
          if (chapLines.length > 0) overviewParts.push(`Chapters:\n${chapLines.join('\n')}`);
          const overviewText = clipText(overviewParts.join('\n\n'), aBudget);
          if (overviewText) {
            aChars += overviewText.length;
            msBlocks = [{
              ref: msId,
              manuscriptId: msId,
              kind: 'manuscript',
              title: draftTitle,
              isAnchored: true,
              text: overviewText,
            }];
          }
        }
      }
    }

    const combinedText = msBlocks.map((b) => b.text).join('\n');
    const novelInfo = await novelOf(resolvedArchiveDir, msId).catch(() => null);
    let chapterPlan = null;
    if (!isQuick && chapNum != null && !leftOutSet.has('kind:plan') && !leftOutSet.has(`${chapterId}:plan`)) {
      chapterPlan = await readStudioChapterPlan(resolvedArchiveDir, msId, chapNum, 2000);
    }

    const summonRows = !blind
      ? await withArchiveIndex(resolvedArchiveDir, async (idx) => {
          await idx.sync();
          return idx.db
            ? idx.db.prepare('SELECT id, date, agent, surface, anchor_ref, anchor_quote, prompt, data_json FROM summons WHERE anchor_ref LIKE ? OR anchor_ref LIKE ? ORDER BY date DESC, id DESC').all(`${msId}%`, 'note:%')
            : [];
        })
      : [];

    // Mend 4: In Studio the draft and its linked notes belong together.
    // Find allowed linked notes belonging to this manuscript (from novel.folders or [[...]] links
    // in the draft/plan/prompt) that actually have earlier questions, strictly obeying privacy rules.
    const linkedNoteMap = new Map();
    const noteSummonRefs = new Set();
    for (const row of summonRows) {
      if (typeof row?.anchor_ref === 'string' && row.anchor_ref.startsWith('note:')) {
        const parsed = parseLinkedNoteRef(row.anchor_ref);
        if (parsed) noteSummonRefs.add(parsed.ref);
      }
    }
    if (noteSummonRefs.size > 0 && !leftOutSet.has('kind:notes')) {
      const candidateRelPaths = new Set();
      // 1. Notes inside the novel's folders (belongs.json or folder matching manuscript title).
      try {
        const noteRows = await studioNotes(resolvedArchiveDir);
        const novel = await novelOf(resolvedArchiveDir, msId, noteRows);
        if (novel?.folders?.length > 0) {
          for (const n of noteRows) {
            if (n?.path && inFolders(n.path, novel.folders)) {
              candidateRelPaths.add(n.path);
            }
          }
        }
      } catch {}

      // 2. Notes linked via [[...]] or markdown links from the current chapter, plan, prompt, or draft chapters.
      const linkTexts = [combinedText, chapterPlan?.text || '', prompt];
      try {
        const asBook = await draftAsBook(resolvedArchiveDir, msId);
        for (const ch of asBook?.texts || []) {
          if (!ch?.id) continue;
          if (isMsExcluded(ch.id, { kind: 'chapter' }) || leftOutSet.has(ch.id)) continue;
          const chText = (ch.blocks || []).map((b) => b.text).join('\n');
          if (chText.includes('[[') || chText.includes('](')) linkTexts.push(chText);
        }
      } catch {}

      const rawTargets = [];
      const seenTarget = new Set();
      for (const src of linkTexts) {
        if (!src) continue;
        NOTE_LINK_RE.lastIndex = 0;
        for (const m of String(src).matchAll(NOTE_LINK_RE)) {
          let target = (m[1] || m[2] || '').trim();
          if (!target || /^https?:\/\//i.test(target) || target.startsWith('#')) continue;
          try { target = decodeURIComponent(target); } catch {}
          const low = target.toLowerCase();
          if (seenTarget.has(low)) continue;
          seenTarget.add(low);
          rawTargets.push(target);
        }
      }
      if (rawTargets.length > 0) {
        const resolvedLinks = await withArchiveIndex(resolvedArchiveDir, async (idx) => {
          if (!idx.db) return [];
          const rows = idx.db.prepare('SELECT rel_path, file_name, title FROM linked_notes').all();
          const byKey = new Map();
          for (const r of rows) {
            const rel = String(r.rel_path || '');
            const stem = String(r.file_name || '').replace(/\.[^.]+$/, '');
            for (const k of [rel, rel.replace(/\.[^.]+$/, ''), stem, r.title || '']) {
              const low = k.trim().toLowerCase();
              if (low && !byKey.has(low)) byKey.set(low, rel);
            }
          }
          const out = [];
          for (const t of rawTargets) {
            const rel = byKey.get(t.toLowerCase()) || byKey.get(t.replace(/\.md$/i, '').toLowerCase());
            if (rel) out.push(rel);
          }
          return out;
        }).catch(() => []);
        for (const rel of resolvedLinks) candidateRelPaths.add(rel);
      }

      // Only check notes that actually have earlier questions, and verify EVERY ONE via readAllowedLinkedNote!
      for (const rel of candidateRelPaths) {
        const noteRef = `note:${rel}`;
        if (!noteSummonRefs.has(noteRef) || leftOutSet.has(noteRef)) continue;
        const loaded = await readAllowedLinkedNote(resolvedArchiveDir, noteRef, exclusions, archiveMap).catch(() => null);
        if (!loaded?.note) continue;
        linkedNoteMap.set(noteRef.toLowerCase(), {
          ref: loaded.note.ref,
          relPath: rel,
          title: loaded.note.title || loaded.note.displayTitle || rel.replace(/\.md$/i, ''),
          href: `#human-memory/n/${rel.split('/').map(encodeURIComponent).join('/')}`,
        });
      }
    }

    const msQuote = (!anchorLeftOut && typeof anchor?.quote === 'string') ? anchor.quote.trim() : '';
    const searchTerms = extractSearchTerms(isQuick && msQuote ? '' : combinedText, '', prompt, msQuote);
    const bBudget = isQuick
      ? Math.min(QUICK_B_CAP, Math.max(0, maxTotalChars - aChars))
      : Math.min(CAP_B, SHARE_B + Math.max(0, aBudget - aChars), Math.max(0, maxTotalChars - aChars));
    const partB = await loadEarlierThreadsForRef(resolvedArchiveDir, {
      summonRows,
      scopeId: msId,
      scopeKind: 'manuscript',
      anchorChapterNum: chapNum,
      linkedNoteMap,
      excludeThreadId: thread?.id || null,
      exclusions,
      archiveMap,
      leftOutSet,
      filterPriorTurns,
      searchTerms,
      promptText: prompt,
      anchorText: msQuote || msBlocks.find((b) => b.ref === anchor?.ref)?.text || msBlocks[0]?.text || '',
      budget: bBudget,
      quick: isQuick,
    });
    const bChars = partB.chars;

    let namedNotes = [];
    let notesSearchPartial = null;
    let mentionedChapters = [];
    let omittedChapters = [];
    let rejectedChanges = [];
    const unread = new Set();
    let fChars = 0;
    if (!isQuick) {
      const fRoom = Math.max(0, maxTotalChars - aChars - bChars);
      if (chapterPlan && fRoom > 200) {
        if (chapterPlan.text.length > Math.min(2000, fRoom)) {
          chapterPlan = { ...chapterPlan, text: clipText(chapterPlan.text, Math.min(2000, fRoom)) };
        }
        fChars += chapterPlan.text.length;
      } else {
        chapterPlan = null;
      }
      if (fRoom - fChars >= MIN_NAMED_CHAPTER_SLICE) {
        const resChaps = await loadMentionedChapters(resolvedArchiveDir, msId, prompt, {
          excludeChapterNum: chapNum,
          isExcluded: isMsExcluded,
          leftOutSet,
          budget: Math.min(3600, fRoom - fChars),
        }).catch(() => {
              unread.add('chapters');
              return { chapters: [], omitted: [], chars: 0 };
            });
        mentionedChapters = resChaps.chapters;
        omittedChapters = resChaps.omitted;
        fChars += resChaps.chars;
      }
      const notesRoom = Math.max(0, fRoom - fChars);
      if (notesRoom > 200) {
        const resNotes = await loadStudioNamedNotes(resolvedArchiveDir, {
          texts: anchorLeftOut ? [prompt] : [combinedText, chapterPlan?.text || '', prompt],
          prompt,
          novelFolders: novelInfo?.folders || [],
          wantPlot: !chapterId ? (!anchorLeftOut || STUDIO_PLOT_PROMPT_RE.test(prompt)) : STUDIO_PLOT_PROMPT_RE.test(prompt),
          includeStyle: !anchorLeftOut,
          exclusions,
          archiveMap,
          leftOutSet,
          budget: Math.min(extractPersonQueries(prompt).length > 0 ? 4200 : 3200, notesRoom),
        }).catch(() => ({ notes: [], chars: 0, notesSearchPartial: null, unread: true }));
            if (resNotes.unread) unread.add('notes');
        namedNotes = resNotes.notes;
        notesSearchPartial = resNotes.notesSearchPartial || null;
        fChars += resNotes.chars;
      }
      const rejRoom = Math.max(0, fRoom - fChars);
      if (chapNum != null && chapterId && !leftOutSet.has(chapterId) && rejRoom > 160) {
        const resRej = await loadStudioRejectedChanges(resolvedArchiveDir, {
          msId,
          chapNum,
          chapterId,
          leftOutSet,
          budget: Math.min(900, rejRoom),
        }).catch(() => ({ items: [], chars: 0 }));
        rejectedChanges = resRej.items;
        fChars += resRej.chars;
      }
    }

    const contextItems = [
      ...msBlocks,
      ...partB.relevant,
      ...partB.otherQuestions,
      ...(chapterPlan ? [chapterPlan] : []),
      ...mentionedChapters,
      ...namedNotes,
      ...rejectedChanges,
    ];
    const sizes = { a: aChars, b: bChars, c: 0, d: fChars, e: 0, total: aChars + bChars + fChars };
    const allQ = [...partB.relevant, ...partB.otherQuestions];
    const receiptParts = [];
    const receiptItems = [];
    if (chapterId) {
      const base = isQuick ? 'this passage' : 'this chapter';
      receiptParts.push(anchorLeftOut ? `${base} (left out)` : base);
      receiptItems.push({ kind: 'chapter', part: 'a', ref: chapterId, label: draftTitle, href: `#studio/${chapterId}`, ...(anchorLeftOut ? { leftOut: true } : {}) });
    } else if (msBlocks.length > 0 || anchorLeftOut) {
      receiptParts.push(anchorLeftOut ? 'this manuscript (left out)' : 'this manuscript');
      receiptItems.push({ kind: 'chapter', part: 'a', ref: msId, label: draftTitle, href: `#studio/${msId}`, ...(anchorLeftOut ? { leftOut: true } : {}) });
    }
    if (allQ.length > 0) {
      receiptParts.push(allQ.length === 1 ? '1 earlier question' : `${allQ.length} earlier questions`);
      for (const q of allQ) {
        receiptItems.push({ kind: 'question', part: 'b', ref: q.id, label: clipText(q.question, 80), by: q.by, date: q.date, place: q.place, href: q.href || `#studio/${q.anchorRef?.split(':')[0] || msId}` });
      }
    }
    if (chapterPlan) {
      receiptParts.push('chapter plan');
      receiptItems.push({ kind: 'plan', part: 'f', ref: chapterPlan.ref, label: chapterPlan.title, href: `#studio/${chapterId}` });
    }
    if (mentionedChapters.length > 0) {
      receiptParts.push(mentionedChapters.length === 1 ? '1 named chapter' : `${mentionedChapters.length} named chapters`);
      for (const ch of mentionedChapters) {
        receiptItems.push({ kind: 'chapter', part: 'f', ref: ch.ref, label: ch.cut ? `${ch.title} (beginning)` : ch.title, href: `#studio/${ch.ref}` });
      }
    }
    if (namedNotes.length > 0) {
      receiptParts.push(namedNotes.length === 1 ? '1 note' : `${namedNotes.length} notes`);
      for (const n of namedNotes) {
        receiptItems.push({ kind: 'note', part: 'f', ref: n.ref, label: n.title, href: n.href });
      }
    }
    if (unread.size > 0) receiptParts.push(couldNotRead(unread));
    const knows = receiptParts.length > 0
      ? { workId: msId, horizon: null, mode: cleanMode, summary: receiptParts.join(', '), sizes, items: receiptItems }
      : null;

    const anchorOnlyLeftOut = anchorLeftOut && (allMsChaptersLeftOut || (msBlocks.length === 0 && !chapterPlan && mentionedChapters.length === 0 && namedNotes.length === 0));
    const anchorLeftOutItem = anchorLeftOut
      ? (firstLeftOutChapter || { workId: msId, ref: chapterId || msId, kind: chapterId ? 'chapter' : 'manuscript', label: draftTitle })
      : null;

    return {
      isBook: false,
      isManuscript: true,
      mode: cleanMode,
      workId: msId,
      manuscriptId: msId,
      title: draftTitle,
      blocks: msBlocks,
      earlierThreads: partB.relevant,
      otherQuestions: partB.otherQuestions,
      chapterPlan,
      mentionedChapters,
      omittedChapters,
      namedNotes,
      ...(notesSearchPartial ? { notesSearchPartial } : {}),
      rejectedChanges,
      contextItems,
      searchTerms,
      anchorRef: chapterId || msId,
      sizes,
      knows,
      anchorLeftOut,
      anchorOnlyLeftOut,
      anchorLeftOutItem,
      leftOutRefs: [...leftOutSet],
      gatherMs: Math.round((performance.now() - t0) * 10) / 10,
    };
  }

  const anchorTextId = anchor?.textId || (anchorRef.startsWith('t-') ? anchorRef.split(/[:#]/)[0] : '');
  const anchorBlockSpec = anchor?.block || (anchorRef.includes(':') ? anchorRef : '');
  const anchorQuote = typeof anchor?.quote === 'string' ? anchor.quote.trim() : '';
  const hasBookHint = Boolean(anchorTextId || (anchor?.workId && anchor.workId.startsWith('w-')) || anchorRef.startsWith('w-'));

  if (!hasBookHint) {
    if (isExplain) throw httpError(400, 'Explain works on a passage of a book.');
    return {
      isBook: false,
      mode: cleanMode,
      workId: anchor?.workId || null,
      title: null,
      blocks: [],
      contextItems: [],
      sizes: { a: 0, b: 0, c: 0, d: 0, e: 0, total: 0 },
      knows: null,
      leftOutRefs: [],
      gatherMs: Math.round((performance.now() - t0) * 10) / 10,
    };
  }

  const hint = horizonHint && typeof horizonHint === 'object' ? horizonHint : {};
  const pageStartRef = explainSpec?.pageStart || normalizePlaceRef(hint.pageStart);
  const pageEndRef = explainSpec?.pageEnd || normalizePlaceRef(hint.pageEnd);
  const selected = Array.isArray(anchor?.blockRefs) && anchor.blockRefs.length > 1 ? anchor.blockRefs : [];
  const passageEndRef = normalizePlaceRef(selected.at(-1)) || explainSpec?.passageEnd || normalizePlaceRef(hint.passageEnd);
  const clientFurthestRef = explainSpec?.furthest || normalizePlaceRef(hint.furthest);
  const wholePage = Boolean(explainSpec?.wholePage || hint.wholePage);

  // 1. Single SQLite index pass: book metadata, ordered chapters, state.json, needed chapter bodies, and summons rows.
  const loaded = await withArchiveIndex(resolvedArchiveDir, async (idx) => {
    await idx.sync();
    let workId = anchor?.workId || null;
    let anchorChapterDoc = null;
    if (anchorTextId) {
      anchorChapterDoc = idx.getTextById(anchorTextId) || (idx.isColdIndexing() ? await idx.readTextFromDiskAsync(anchorTextId) : null);
      if (anchorChapterDoc?.workId) workId = anchorChapterDoc.workId;
    }
    if (!workId && anchorRef.startsWith('w-')) workId = anchorRef;
    if (!workId) return null;

    const work = idx.getWorkById(workId) || (idx.isColdIndexing() ? await idx.readWorkFromDiskAsync(workId) : null);
    if (!work) return null;

    const chapters = idx.getWorkTexts(workId, { includeBlocks: false });
    if (!chapters || chapters.length === 0) return null;
    const bookHeadings = typeof idx.getBookHeadings === 'function' ? idx.getBookHeadings(workId) : [];

    const chapterIdxById = new Map(chapters.map((c, i) => [c.id, i]));
    const effectiveAnchorTextId = anchorTextId && chapterIdxById.has(anchorTextId) ? anchorTextId : chapters[0].id;
    const chapterCache = new Map();
    if (anchorChapterDoc && anchorChapterDoc.id === effectiveAnchorTextId) {
      chapterCache.set(effectiveAnchorTextId, anchorChapterDoc);
    }

    const loadChap = async (tid) => {
      if (!tid || !chapterIdxById.has(tid)) return null;
      if (chapterCache.has(tid)) return chapterCache.get(tid);
      const doc = idx.getTextById(tid) || (idx.isColdIndexing() ? await idx.readTextFromDiskAsync(tid) : null);
      if (doc) chapterCache.set(tid, doc);
      return doc;
    };

    const stateDoc = await readJsonIfExists(safeResolve(resolvedArchiveDir, 'state.json'), {});
    const statePlace = normalizePlaceRef(stateDoc?.[`place.${workId}`]);
    const stateFurthest = normalizePlaceRef(stateDoc?.[`furthest.${workId}`]);

    const anchorChap = await loadChap(effectiveAnchorTextId);
    if (!anchorChap) return null;

    const resolvePos = async (placeRef, fallbackQuote = '') => {
      if (!placeRef) return null;
      const tid = placeRef.textId && chapterIdxById.has(placeRef.textId) ? placeRef.textId : null;
      if (!tid) return null;
      const cIdx = chapterIdxById.get(tid);
      const doc = await loadChap(tid);
      const blocks = Array.isArray(doc?.blocks) ? doc.blocks : [];
      if (blocks.length === 0) return { textId: tid, chapterIdx: cIdx, blockIdx: -1, blockId: null };
      const bIdx = resolveBlockIdx(blocks, tid, placeRef.block, fallbackQuote, { defaultEnd: placeRef.end === true });
      return {
        textId: tid,
        chapterIdx: cIdx,
        blockIdx: bIdx,
        blockId: blocks[bIdx]?.id || `${tid}:${blocks[bIdx]?.n ?? bIdx + 1}`,
      };
    };

    const anchorChapIdx = chapterIdxById.get(effectiveAnchorTextId);
    const anchorBlocks = Array.isArray(anchorChap.blocks) ? anchorChap.blocks : [];
    const anchorStartIdx = resolveBlockIdx(anchorBlocks, effectiveAnchorTextId, anchorBlockSpec, anchorQuote);
    const anchorStartPos = {
      textId: effectiveAnchorTextId,
      chapterIdx: anchorChapIdx,
      blockIdx: anchorStartIdx,
      blockId: anchorBlocks[anchorStartIdx]?.id || `${effectiveAnchorTextId}:${anchorBlocks[anchorStartIdx]?.n ?? anchorStartIdx + 1}`,
    };

    const passageEndPos = (await resolvePos(passageEndRef)) || anchorStartPos;
    const pageStartPos = await resolvePos(pageStartRef);
    const pageEndPos = await resolvePos(pageEndRef);
    const statePlacePos = await resolvePos(statePlace);
    const stateFurthestPos = await resolvePos(stateFurthest);
    const clientFurthestPos = await resolvePos(clientFurthestRef);
    const prevThreadHorizon = thread?.explain?.horizon?.textId && chapterIdxById.has(thread.explain.horizon.textId)
      ? await resolvePos({ textId: thread.explain.horizon.textId, block: thread.explain.horizon.blockId })
      : null;

    // Hard horizon: furthest place read OR end of page in view (or passage end), whichever is later.
    let horizon = anchorStartPos;
    for (const cand of [passageEndPos, pageEndPos, statePlacePos, stateFurthestPos, clientFurthestPos, prevThreadHorizon]) {
      if (cand && comparePos(cand, horizon) > 0) horizon = cand;
    }

    const horizonChapter = await loadChap(horizon.textId);

    const prevChapId = !isQuick && anchorChapIdx > 0 ? chapters[anchorChapIdx - 1].id : null;
    const charsBeforeInChapter = anchorBlocks.slice(0, Math.max(0, anchorStartIdx))
      .reduce((n, b) => n + extractBlockText(b).length, 0);
    const prevChapter = prevChapId && charsBeforeInChapter < 4_500 ? await loadChap(prevChapId) : null;

    const effectiveEndPos = wholePage && pageEndPos && comparePos(pageEndPos, anchorStartPos) >= 0
      ? pageEndPos
      : (comparePos(passageEndPos, anchorStartPos) >= 0 ? passageEndPos : anchorStartPos);
    const passageChapters = [anchorChap];
    if (effectiveEndPos.chapterIdx > anchorChapIdx) {
      const touched = new Set(selected.map(ref => normalizePlaceRef(ref)?.textId));
      for (let i = anchorChapIdx + 1; i <= effectiveEndPos.chapterIdx; i++) {
        const id = chapters[i].id;
        if (touched.has(id) || id === effectiveEndPos.textId) passageChapters.push(await loadChap(id));
      }
    }

    // Fast SQLite read of all summons anchored to chapters of this book (even 400+ rows takes ~2ms!).
    let summonRows = [];
    if (!blind && idx.db) {
      try {
        summonRows = idx.db
          .prepare('SELECT id, date, agent, surface, anchor_ref, anchor_quote, prompt, data_json FROM summons WHERE anchor_ref LIKE ? ORDER BY date DESC, id DESC')
          .all('t-%');
      } catch {}
    }

    return {
      workId,
      work,
      chapters,
      bookHeadings,
      chapterIdxById,
      anchorChap,
      anchorChapIdx,
      anchorStartPos,
      passageStartPos: (wholePage && pageStartPos && comparePos(pageStartPos, effectiveEndPos) <= 0)
        ? pageStartPos
        : anchorStartPos,
      passageEndPos: comparePos(effectiveEndPos, horizon) <= 0 ? effectiveEndPos : horizon,
      horizon,
      horizonChapter,
      prevChapter,
      passageChapters,
      summonRows,
    };
  });

  if (!loaded) {
    if (isExplain) throw httpError(404, 'That book or chapter was not found in this archive.');
    return {
      isBook: false,
      mode: cleanMode,
      workId: anchor?.workId || null,
      title: null,
      blocks: [],
      contextItems: [],
      sizes: { a: 0, b: 0, c: 0, d: 0, e: 0, total: 0 },
      knows: null,
      leftOutRefs: [],
      gatherMs: Math.round((performance.now() - t0) * 10) / 10,
    };
  }

  const {
    workId,
    work,
    chapters,
    bookHeadings,
    chapterIdxById,
    anchorChap,
    anchorChapIdx,
    anchorStartPos,
    passageStartPos,
    passageEndPos,
    horizon,
    horizonChapter,
    prevChapter,
    passageChapters,
    summonRows,
  } = loaded;

  // 2. Load existing privacy exclusions & per-book leave-out list ONCE.
  const [exclusions, leftOutDoc] = await Promise.all([
    exclusionsForAgents(resolvedArchiveDir),
    readBookLeftOut(resolvedArchiveDir, workId),
  ]);
  const archiveMap = exclusions.items.length > 0 ? await loadArchiveExclusionMap(resolvedArchiveDir, summonRows.length ? workId : null) : null;
  const leftOutSet = new Set(leftOutDoc.leftOut.map((x) => x.ref));
  const isRefExcluded = (ref, meta = {}) => (
    exclusions.items.length > 0 && Boolean(matchExclusion(exclusions, ref, { workId, ...meta }, archiveMap))
  );

  const workWithHeadings = bookHeadings.length ? { ...work, foundHeadings: bookHeadings } : work;
  const textOrder = chapters.map((c) => c.id);
  const chapterTitleAt = (doc, blockIdx, blockId = null) => {
    if (!doc) return '';
    const fallback = displayChapter(doc, work).title || doc.id;
    return chapterNameAt(workWithHeadings, { textId: doc.id, blockId, blockIndex: blockIdx }, fallback, {
      textOrder,
      isExcluded: isRefExcluded,
    }) || fallback;
  };

  const metaDisplay = displayBook(work);
  const bookTitle = metaDisplay?.title || work.title || workId;
  const bookAuthor = metaDisplay?.author || work.author || '';
  const anchorHidden = Boolean(
    leftOutSet.has(anchorChap.id) || (anchorStartPos.blockId && leftOutSet.has(anchorStartPos.blockId))
  );
  const anchorChapTitle = anchorHidden
    ? ''
    : (chapterTitleAt(anchorChap, anchorStartPos.blockIdx, anchorStartPos.blockId) || anchorChap.id);
  const anchorParagraphN = anchorHidden
    ? null
    : (anchorChap.blocks?.[anchorStartPos.blockIdx]?.n ?? (anchorStartPos.blockIdx + 1));
  const horizonHidden = Boolean(
    horizonChapter && (
      leftOutSet.has(horizonChapter.id) ||
      isRefExcluded(horizonChapter.id, { textId: horizonChapter.id, kind: 'text' }) ||
      (horizon.blockId && (leftOutSet.has(horizon.blockId) || isRefExcluded(horizon.blockId, { textId: horizonChapter.id, kind: 'block' })))
    )
  );
  let horizonChapTitle = (!horizonHidden && horizonChapter)
    ? (chapterTitleAt(horizonChapter, horizon.blockIdx, horizon.blockId) || horizon.textId)
    : '';
  let horizonParagraphN = (!horizonHidden && horizonChapter)
    ? (horizonChapter.blocks?.[horizon.blockIdx]?.n ?? (horizon.blockIdx + 1))
    : null;

  // Short-circuit if book or anchored passage is private (previewOutbound produces standard 403).
  if (
    isRefExcluded(workId, { kind: 'work' }) ||
    isRefExcluded(anchorChap.id, { textId: anchorChap.id, kind: 'text' }) ||
    (anchorStartPos.blockId && isRefExcluded(anchorStartPos.blockId, { textId: anchorChap.id, kind: 'block' }))
  ) {
    return {
      isBook: true,
      mode: cleanMode,
      wholePage,
      workId,
      bookTitle,
      bookAuthor,
      anchorChapTitle,
      anchorParagraphN,
      horizonChapTitle,
      horizonParagraphN,
      title: [bookTitle, anchorChapTitle].filter(Boolean).join(' · '),
      spec: explainSpec,
      horizon,
      horizonChapter,
      chapters,
      chaptersUpToHorizon: [],
      beforeBlocks: [],
      passageBlocks: [],
      afterBlocks: [],
      earlierThreads: [],
      otherQuestions: [],
      storySoFar: '',
      storyMatchesHorizon: false,
      bookNotes: [],
      earlierHits: [],
      blocks: [],
      contextItems: [],
      searchTerms: { names: [], pronounOwners: [], rare: [], allLower: new Set(), query: '' },
      anchorRef: anchorStartPos.blockId || anchorChap.id,
      sizes: { a: 0, b: 0, c: 0, d: 0, e: 0, total: 0 },
      knows: null,
      leftOutRefs: [...leftOutSet],
      gatherMs: Math.round((performance.now() - t0) * 10) / 10,
    };
  }

  // Chapter titles ONLY up to horizon (never leak later or left-out titles!).
  const chaptersUpToHorizon = [];
  if (Array.isArray(bookHeadings) && bookHeadings.length > 0) {
    for (let i = 0; i < bookHeadings.length; i++) {
      const hd = bookHeadings[i];
      const hti = chapterIdxById.get(hd.textId);
      if (hti == null) continue;
      const hbi = Number.isInteger(hd.blockIndex) ? hd.blockIndex : 0;
      if (hti > horizon.chapterIdx || (hti === horizon.chapterIdx && hbi > horizon.blockIdx)) break;
      if (isRefExcluded(hd.textId, { textId: hd.textId, kind: 'text' }) || leftOutSet.has(hd.textId)) continue;
      if (hd.blockId && (isRefExcluded(hd.blockId, { textId: hd.textId, kind: 'block' }) || leftOutSet.has(hd.blockId))) continue;
      chaptersUpToHorizon.push({ id: hd.blockId || hd.textId, textId: hd.textId, n: i + 1, title: displayHeadingTitle(hd.title) });
    }
  } else {
    for (let i = 0; i <= horizon.chapterIdx; i++) {
      const c = chapters[i];
      if (isRefExcluded(c.id, { textId: c.id, kind: 'text' }) || leftOutSet.has(c.id)) continue;
      chaptersUpToHorizon.push({ id: c.id, n: c.n ?? i + 1, title: c.title || c.id });
    }
  }
  if (horizonHidden && chaptersUpToHorizon.length > 0) {
    const lastVisible = chaptersUpToHorizon.at(-1);
    const lastVisibleTextId = lastVisible?.textId || lastVisible?.id || '';
    if (lastVisibleTextId && lastVisibleTextId !== anchorChap.id) {
      horizonChapTitle = lastVisible.title || '';
    }
  }

  const clipBlock = (rawText, keepQuote = '') => {
    if (rawText.length <= KNOWS_MAX_BLOCK_CHARS) return rawText;
    if (keepQuote) {
      const idx = rawText.indexOf(keepQuote.slice(0, 60));
      if (idx > KNOWS_MAX_BLOCK_CHARS - 200) {
        const start = Math.max(0, idx - 400);
        return '…' + clipText(rawText.slice(start), KNOWS_MAX_BLOCK_CHARS - 1);
      }
    }
    return clipText(rawText, KNOWS_MAX_BLOCK_CHARS);
  };

  // Short-circuit if the whole book is left out (same refusal + Put back flow as Team).
  if (leftOutSet.has(workId)) {
    return {
      isBook: true,
      mode: cleanMode,
      wholePage,
      workId,
      bookTitle,
      bookAuthor,
      anchorChapTitle,
      anchorParagraphN,
      horizonChapTitle,
      horizonParagraphN,
      title: [bookTitle, anchorChapTitle].filter(Boolean).join(' · '),
      spec: explainSpec,
      horizon,
      horizonChapter,
      chapters,
      chaptersUpToHorizon: [],
      beforeBlocks: [],
      passageBlocks: [],
      afterBlocks: [],
      earlierThreads: [],
      otherQuestions: [],
      storySoFar: '',
      storyMatchesHorizon: false,
      bookNotes: [],
      earlierHits: [],
      blocks: [],
      contextItems: [],
      searchTerms: { names: [], pronounOwners: [], rare: [], allLower: new Set(), query: '' },
      anchorRef: anchorStartPos.blockId || anchorChap.id,
      sizes: { a: 0, b: 0, c: 0, d: 0, e: 0, total: 0 },
      knows: null,
      anchorLeftOut: true,
      anchorOnlyLeftOut: true,
      anchorLeftOutItem: { workId, ref: workId, kind: 'book', label: bookTitle },
      leftOutRefs: [...leftOutSet],
      gatherMs: Math.round((performance.now() - t0) * 10) / 10,
    };
  }

  // =========================================================================
  // PART A (core): Chosen words + immediate lines around them (<= horizon)
  // =========================================================================
  const aCoreShare = isQuick
    ? QUICK_A_CAP
    : Math.min(wholePage ? WHOLE_PAGE_A_CORE : SHARE_A_CORE, maxTotalChars);
  const anchorLeftOut = Boolean(
    leftOutSet.has(anchorChap.id) || (anchorStartPos.blockId && leftOutSet.has(anchorStartPos.blockId))
  );
  const anchorLeftOutItem = anchorLeftOut
    ? {
        workId,
        ref: leftOutSet.has(anchorChap.id) ? anchorChap.id : anchorStartPos.blockId,
        kind: 'chapter',
        label: anchorChapTitle,
      }
    : null;
  const passageBlocks = [];
  const passageBlockRefs = new Set();
  let aChars = 0;
  let pageCapped = false;
  let pageOmittedCount = 0;
  let pageFirstOmittedRef = null;
  let pageLastOmittedRef = null;
  const pageOmittedRefs = [];

  const appendPassageFromChapter = (doc, cIdx, fromIdx, toIdx) => {
    if (!doc || cIdx > horizon.chapterIdx) return;
    if (isRefExcluded(doc.id, { textId: doc.id, kind: 'text' }) || leftOutSet.has(doc.id)) return;
    const maxAllowed = cIdx === horizon.chapterIdx ? Math.min(toIdx, horizon.blockIdx) : toIdx;
    const blocks = Array.isArray(doc.blocks) ? doc.blocks : [];
    const chTitle = displayChapter(doc, work).title || doc.id;
    const footnotesByBlock = new Map();
    for (const fn of Array.isArray(doc.footnotes) ? doc.footnotes : []) {
      if (!fn?.id || !fn.block) continue;
      if (isRefExcluded(fn.id, { textId: doc.id, kind: 'footnote' })) continue;
      if (isRefExcluded(fn.block, { textId: doc.id, kind: 'block' })) continue;
      const list = footnotesByBlock.get(fn.block) || [];
      list.push(fn);
      footnotesByBlock.set(fn.block, list);
    }

    for (let i = Math.max(0, fromIdx); i <= Math.min(blocks.length - 1, maxAllowed); i++) {
      const b = blocks[i];
      const ref = b?.id || `${doc.id}:${b?.n ?? i + 1}`;
      if (leftOutSet.has(ref) || isRefExcluded(ref, { textId: doc.id, kind: 'block' })) continue;
      const rawText = extractBlockText(b, { withEmphasis: true });
      if (!rawText) continue;
      let text = clipBlock(rawText, anchorQuote);
      const fns = footnotesByBlock.get(ref);
      if (fns && fns.length > 0) {
        const fnStr = fns.map((f) => `[Note ${f.label || f.id}: ${footnoteText(f)}]`).join(' ');
        if (fnStr && text.length + fnStr.length + 1 <= KNOWS_MAX_BLOCK_CHARS) {
          text = `${text} ${fnStr}`;
        }
      }
      if (pageCapped || (aChars + text.length > aCoreShare && passageBlocks.length > 0)) {
        pageCapped = true;
        pageOmittedCount += 1;
        if (!pageFirstOmittedRef) pageFirstOmittedRef = ref;
        pageLastOmittedRef = ref;
        if (pageOmittedRefs.length < 24) pageOmittedRefs.push(ref);
        continue;
      }
      aChars += text.length;
      passageBlockRefs.add(ref);
      const blkTitle = bookHeadings.length ? chapterTitleAt(doc, i, ref) : chTitle;
      passageBlocks.push({
        ref,
        workId,
        textId: doc.id,
        kind: 'block',
        title: `${bookTitle} · ${blkTitle} · ¶${b?.n ?? i + 1}`,
        chapterTitle: blkTitle,
        paragraphN: b?.n ?? i + 1,
        isAnchored: true,
        text,
      });
    }
  };

  if (passageStartPos.textId === passageEndPos.textId) {
    const startIdx = passageStartPos.blockIdx;
    let endIdx = passageEndPos.blockIdx;
    if (wholePage && !pageStartRef && !pageEndRef) {
      endIdx = Math.min(horizon.chapterIdx === anchorChapIdx ? horizon.blockIdx : (anchorChap.blocks.length - 1), startIdx + 3);
    }
    appendPassageFromChapter(anchorChap, anchorChapIdx, startIdx, endIdx);
  } else {
    for (const doc of passageChapters) {
      if (!doc) continue;
      const from = doc.id === passageStartPos.textId ? passageStartPos.blockIdx : 0;
      const to = doc.id === passageEndPos.textId ? passageEndPos.blockIdx : (doc.blocks?.length || 0) - 1;
      appendPassageFromChapter(doc, chapterIdxById.get(doc.id), from, to);
    }
  }

  // Immediate lines before passage (up to 2 blocks for `a` core; full chapter expansion happens with leftover room).
  const anchorBlocksArr = Array.isArray(anchorChap.blocks) ? anchorChap.blocks : [];
  const beforeBlocksReversed = [];
  let windowStartIdxInAnchorChap = passageStartPos.blockIdx;

  const pullBeforeInAnchorChap = (minIdx, charCap) => {
    if (isRefExcluded(anchorChap.id, { textId: anchorChap.id, kind: 'text' }) || leftOutSet.has(anchorChap.id)) return;
    for (let i = windowStartIdxInAnchorChap - 1; i >= Math.max(0, minIdx); i--) {
      if (anchorChapIdx === horizon.chapterIdx && i > horizon.blockIdx) continue;
      const b = anchorBlocksArr[i];
      const ref = b?.id || `${anchorChap.id}:${b?.n ?? i + 1}`;
      if (passageBlockRefs.has(ref) || leftOutSet.has(ref) || isRefExcluded(ref, { textId: anchorChap.id, kind: 'block' })) continue;
      const rawText = extractBlockText(b, { withEmphasis: true });
      if (!rawText) continue;
      const text = clipBlock(rawText);
      if (aChars + text.length > charCap) break;
      aChars += text.length;
      windowStartIdxInAnchorChap = i;
      const blkTitle = bookHeadings.length ? chapterTitleAt(anchorChap, i, ref) : anchorChapTitle;
      beforeBlocksReversed.push({
        ref,
        workId,
        textId: anchorChap.id,
        kind: 'block',
        title: `${bookTitle} · ${blkTitle} · ¶${b?.n ?? i + 1}`,
        chapterTitle: blkTitle,
        paragraphN: b?.n ?? i + 1,
        isAnchored: false,
        text,
      });
    }
  };
  pullBeforeInAnchorChap(passageStartPos.blockIdx - 2, aCoreShare);

  // Immediate lines right AFTER the passage that are strictly <= horizon (already read or in view).
  const afterBlocks = [];
  if (comparePos(passageEndPos, horizon) < 0) {
    const endDoc = passageEndPos.textId === anchorChap.id
      ? anchorChap
      : (passageChapters.find((d) => d && d.id === passageEndPos.textId) || null);
    if (endDoc && !isRefExcluded(endDoc.id, { textId: endDoc.id, kind: 'text' }) && !leftOutSet.has(endDoc.id)) {
      const endChapIdx = chapterIdxById.get(endDoc.id);
      const endChapTitle = displayChapter(endDoc, work).title || endDoc.id;
      const endBlocksArr = Array.isArray(endDoc.blocks) ? endDoc.blocks : [];
      const maxAfterIdx = endChapIdx === horizon.chapterIdx
        ? Math.min(endBlocksArr.length - 1, horizon.blockIdx, passageEndPos.blockIdx + 2)
        : Math.min(endBlocksArr.length - 1, passageEndPos.blockIdx + 2);
      const afterCap = isQuick ? AFTER_BLOCKS_CAP_QUICK : AFTER_BLOCKS_CAP_FULL;
      let afterChars = 0;
      for (let i = passageEndPos.blockIdx + 1; i <= maxAfterIdx; i++) {
        if (endChapIdx === horizon.chapterIdx && i > horizon.blockIdx) break;
        const b = endBlocksArr[i];
        const ref = b?.id || `${endDoc.id}:${b?.n ?? i + 1}`;
        if (passageBlockRefs.has(ref) || leftOutSet.has(ref) || isRefExcluded(ref, { textId: endDoc.id, kind: 'block' })) continue;
        const rawText = extractBlockText(b, { withEmphasis: true });
        if (!rawText) continue;
        let text = clipBlock(rawText);
        const room = Math.min(afterCap - afterChars, maxTotalChars - aChars);
        if (text.length > room) {
          if (afterBlocks.length === 0 && room >= 240) {
            text = clipText(text, room);
          } else {
            break;
          }
        }
        afterChars += text.length;
        aChars += text.length;
        const blkTitle = bookHeadings.length ? chapterTitleAt(endDoc, i, ref) : endChapTitle;
        afterBlocks.push({
          ref,
          workId,
          textId: endDoc.id,
          kind: 'block',
          title: `${bookTitle} · ${blkTitle} · ¶${b?.n ?? i + 1}`,
          chapterTitle: blkTitle,
          paragraphN: b?.n ?? i + 1,
          isAnchored: false,
          text,
        });
      }
    }
  }

  let rollover = Math.max(0, aCoreShare - aChars);

  // Preceding 8 blocks plain text (for pronoun-owner search term extraction).
  const immediatePrevTexts = [];
  if (!leftOutSet.has(anchorChap.id)) {
    for (let i = Math.max(0, passageStartPos.blockIdx - 8); i < Math.max(0, passageStartPos.blockIdx); i++) {
      const b = anchorBlocksArr[i];
      const ref = b?.id || `${anchorChap.id}:${b?.n ?? i + 1}`;
      if (leftOutSet.has(ref) || isRefExcluded(ref, { textId: anchorChap.id, kind: 'block' })) continue;
      const t = extractBlockText(b);
      if (t) immediatePrevTexts.push(t);
    }
  }
  if (immediatePrevTexts.length < 4 && prevChapter && !leftOutSet.has(prevChapter.id) && !isRefExcluded(prevChapter.id, { textId: prevChapter.id, kind: 'text' })) {
    const prevArr = Array.isArray(prevChapter.blocks) ? prevChapter.blocks : [];
    for (let i = Math.max(0, prevArr.length - (4 - immediatePrevTexts.length)); i < prevArr.length; i++) {
      const b = prevArr[i];
      const ref = b?.id || `${prevChapter.id}:${b?.n ?? i + 1}`;
      if (leftOutSet.has(ref) || isRefExcluded(ref, { textId: prevChapter.id, kind: 'block' })) continue;
      const t = extractBlockText(b);
      if (t) immediatePrevTexts.unshift(t);
    }
  }
  const passageCombinedText = passageBlocks.map((b) => b.text).join('\n');
  // For default Explain brief/more prompts ("Explain this passage"), search by the passage itself, not the generic prompt words.
  const searchPrompt = (isExplain && (explainSpec?.depth === 'brief' || explainSpec?.depth === 'more')) ? '' : prompt;
  const searchTerms = extractSearchTerms(passageCombinedText, immediatePrevTexts.join('\n'), searchPrompt, anchorLeftOut ? '' : anchorQuote);

  // =========================================================================
  // PART B: Earlier questions & answers in this book (<= horizon)
  // =========================================================================
  const bBudget = isQuick
    ? Math.min(QUICK_B_CAP, Math.max(0, maxTotalChars - aChars))
    : Math.min(CAP_B, SHARE_B + rollover, Math.max(0, maxTotalChars - aChars));

  const partB = await loadPartB(resolvedArchiveDir, {
    summonRows,
    workId,
    excludeThreadId: thread?.id || null,
    chapters,
    chapterIdxById,
    horizon,
    horizonChapter,
    anchorPos: anchorStartPos,
    exclusions,
    archiveMap,
    leftOutSet,
    filterPriorTurns,
    searchTerms,
    promptText: searchPrompt,
    anchorText: anchorQuote || passageBlocks.find((b) => b.ref === (anchorStartPos.blockId || anchorChap.id))?.text || passageBlocks[0]?.text || '',
    budget: bBudget,
    quick: isQuick,
  });
  const bChars = partB.chars;
  rollover = isQuick ? 0 : Math.max(0, bBudget - bChars);

  // Quick mode stops right here: ONLY a, the thread, and the 2 nearest of b!
  if (isQuick) {
    const beforeBlocks = beforeBlocksReversed.reverse();
    const contextItems = [...beforeBlocks, ...passageBlocks, ...afterBlocks, ...partB.relevant];
    const sizes = { a: aChars, b: bChars, c: 0, d: 0, e: 0, total: aChars + bChars };
    const knows = buildKnowsReceipt({
      workId,
      horizon,
      mode: cleanMode,
      wholePage,
      anchorChap: { id: anchorChap.id, title: anchorChapTitle },
      anchorStartPos,
      anchorLeftOut,
      earlierThreads: partB.relevant,
      otherQuestions: [],
      storySoFar: '',
      bookNotes: [],
      earlierHits: [],
      sizes,
    });
    const anchorOnlyLeftOut = anchorLeftOut && beforeBlocks.length === 0 && passageBlocks.length === 0 && afterBlocks.length === 0;
    return {
      isBook: true,
      mode: cleanMode,
      wholePage,
      workId,
      bookTitle,
      bookAuthor,
      anchorChapTitle,
      anchorParagraphN,
      horizonChapTitle,
      horizonParagraphN,
      title: [bookTitle, anchorChapTitle].filter(Boolean).join(' · '),
      spec: null,
      horizon,
      horizonChapter,
      chapters,
      chaptersUpToHorizon,
      beforeBlocks,
      passageBlocks,
      afterBlocks,
      earlierThreads: partB.relevant,
      otherQuestions: [],
      storySoFar: '',
      storyMatchesHorizon: false,
      bookNotes: [],
      earlierHits: [],
      blocks: [...beforeBlocks, ...passageBlocks, ...afterBlocks],
      contextItems,
      searchTerms,
      anchorRef: anchorStartPos.blockId || anchorChap.id,
      sizes,
      knows,
      anchorLeftOut,
      anchorOnlyLeftOut,
      anchorLeftOutItem,
      leftOutRefs: [...leftOutSet],
      gatherMs: Math.round((performance.now() - t0) * 10) / 10,
    };
  }

  // =========================================================================
  // PART C: The story so far (<= horizon)
  // =========================================================================
  const cBudget = Math.min(CAP_C, SHARE_C + rollover, Math.max(0, maxTotalChars - aChars - bChars));
  const anyChapLeftOut = chaptersUpToHorizon.some((c) => leftOutSet.has(c.textId || c.id));
  let storyEntry = null;
  if (cBudget >= 100 && !leftOutSet.has('kind:story') && !anyChapLeftOut) {
    storyEntry = await readBookStoryAtHorizon(resolvedArchiveDir, workId, horizon, {
      exclusions,
      archiveMap,
      chapters,
    });
  }
  const storySoFar = storyEntry ? clipText(storyEntry.summary, cBudget) : '';
  const storyMatchesHorizon = Boolean(storyEntry && comparePos(storyEntry.horizon, horizon) === 0);
  const cChars = storySoFar.length;
  rollover = Math.max(0, cBudget - cChars);

  // =========================================================================
  // PART D: Person's own marks & notes in this book, near ones first (<= horizon)
  // =========================================================================
  const dBudget = Math.min(CAP_D, SHARE_D + rollover, Math.max(0, maxTotalChars - aChars - bChars - cChars));
  const partD = await loadPartD(resolvedArchiveDir, {
    workId,
    chapters,
    chapterIdxById,
    horizon,
    horizonChapter,
    anchorPos: anchorStartPos,
    exclusions,
    archiveMap,
    leftOutSet,
    searchTerms,
    budget: dBudget,
  });
  const bookNotes = partD.notes;
  const dChars = partD.chars;
  rollover = Math.max(0, dBudget - dChars);

  // =========================================================================
  // Expand PART A backwards through chapter so far (leaving room for Part E, capped at CAP_A)
  // =========================================================================
  const hasEarlierMaterial = !leftOutSet.has('kind:earlier-places') && (anchorChapIdx > 0 || passageStartPos.blockIdx > 8);
  const eReserve = hasEarlierMaterial && searchTerms.query ? Math.min(SHARE_E, Math.max(0, maxTotalChars - aChars - bChars - cChars - dChars)) : 0;
  const aExpandedCap = Math.min(CAP_A, Math.max(aChars, maxTotalChars - bChars - cChars - dChars - eReserve));

  pullBeforeInAnchorChap(0, aExpandedCap);

  let pulledPrevChap = false;
  const pullFromPrevChap = (charCap) => {
    if (pulledPrevChap || windowStartIdxInAnchorChap !== 0 || !prevChapter) return;
    if (isRefExcluded(prevChapter.id, { textId: prevChapter.id, kind: 'text' }) || leftOutSet.has(prevChapter.id)) return;
    if (charCap - aChars <= 300) return;
    pulledPrevChap = true;
    const prevTitle = displayChapter(prevChapter, work).title || prevChapter.id;
    const prevArr = Array.isArray(prevChapter.blocks) ? prevChapter.blocks : [];
    for (let i = prevArr.length - 1; i >= 0; i--) {
      const b = prevArr[i];
      const ref = b?.id || `${prevChapter.id}:${b?.n ?? i + 1}`;
      if (isRefExcluded(ref, { textId: prevChapter.id, kind: 'block' }) || leftOutSet.has(ref)) continue;
      const rawText = extractBlockText(b, { withEmphasis: true });
      if (!rawText) continue;
      const text = clipBlock(rawText);
      if (aChars + text.length > charCap) break;
      aChars += text.length;
      const blkTitle = bookHeadings.length ? chapterTitleAt(prevChapter, i, ref) : prevTitle;
      beforeBlocksReversed.push({
        ref,
        workId,
        textId: prevChapter.id,
        kind: 'block',
        title: `${bookTitle} · ${blkTitle} · ¶${b?.n ?? i + 1}`,
        chapterTitle: blkTitle,
        paragraphN: b?.n ?? i + 1,
        isAnchored: false,
        text,
      });
    }
  };
  pullFromPrevChap(aExpandedCap);

  const includedRefs = new Set([
    ...beforeBlocksReversed.map((b) => b.ref),
    ...passageBlocks.map((b) => b.ref),
    ...afterBlocks.map((b) => b.ref),
  ]);

  // =========================================================================
  // PART E: Earlier places with the same names, pronoun owners, or rare words
  // =========================================================================
  const eBudget = Math.min(CAP_E, Math.max(0, maxTotalChars - aChars - bChars - cChars - dChars));
  const earlierHits = [];
  let eChars = 0;

  if (!leftOutSet.has('kind:earlier-places') && searchTerms.query && eBudget >= 200) {
    const rawEarlier = [];
    const titleById = new Map(chapters.map((c) => [c.id, c.title || c.id]));

    if (anchorChapIdx > 0) {
      const shutParts = new Map(
        exclusions.items
          .filter((x) => !/^(?:w-|ms-|h-|a-|note:|note-folder:|all:)/.test(x.ref))
          .map((x) => [x.ref, x])
      );
      const names = exclusions.items.length > 0 ? await closedNames(resolvedArchiveDir) : null;
      const runFind = (q, limit) => findPassages(resolvedArchiveDir, {
        q,
        kinds: 'passage',
        workId,
        limit,
        maxChapters: SEARCH_MAX_CHAPTERS,
        skipSync: true,
        snippetChars: 240,
        mayRead: (row) => {
          const tid = row?.text_id;
          if (!tid || !chapterIdxById.has(tid)) return false;
          const cIdx = chapterIdxById.get(tid);
          if (cIdx >= anchorChapIdx || cIdx > horizon.chapterIdx) return false;
          if (leftOutSet.has(tid) || isRefExcluded(tid, { textId: tid, kind: 'text' })) return false;
          return true;
        },
        isPrivate: shutParts.size > 0 ? (id) => shutParts.has(id) : null,
        asSent: names ? (text, { beside = '', cut = false } = {}) => withoutNames(names, text, { beside, whole: !cut }) : undefined,
      });

      const focusTerms = searchTerms.focusNamesLower?.size > 0 ? [...searchTerms.focusNamesLower].slice(0, 4) : [];
      const found = await runFind(searchTerms.query, 12);
      const seenHitRefs = new Set();
      const pushHit = (hit, extraBonus = 0) => {
        if (!hit.textId || !chapterIdxById.has(hit.textId)) return;
        const cIdx = chapterIdxById.get(hit.textId);
        if (cIdx >= anchorChapIdx || cIdx > horizon.chapterIdx) return;
        if (seenHitRefs.has(hit.ref) || includedRefs.has(hit.ref) || leftOutSet.has(hit.ref) || leftOutSet.has(hit.textId)) return;
        if (hit.under && isRefExcluded(hit.under, { textId: hit.textId, kind: 'block' })) return;
        if (isRefExcluded(hit.ref, { textId: hit.textId, kind: 'block' })) return;
        seenHitRefs.add(hit.ref);
        const m = String(hit.under || hit.ref || '').match(/(\d+)$/);
        const bIdx = m ? Math.max(0, Number(m[1]) - 1) : 0;
        const fallbackHitTitle = titleById.get(hit.textId) || hit.textId;
        const chTitle = chapterNameAt(workWithHeadings, { textId: hit.textId, blockId: hit.under || hit.ref, blockIndex: bIdx }, fallbackHitTitle, {
          textOrder,
          isExcluded: isRefExcluded,
        }) || fallbackHitTitle;
        const lowSnip = String(hit.snippet || '').toLowerCase();
        let focusBonus = extraBonus;
        if (searchTerms.focusNamesLower?.size) {
          for (const fn of searchTerms.focusNamesLower) {
            if (lowSnip.includes(fn)) focusBonus += 25;
          }
        }
        if (searchTerms.focusLower?.size) {
          for (const ft of searchTerms.focusLower) {
            if (lowSnip.includes(ft)) focusBonus += 4;
          }
        }
        rawEarlier.push({
          ref: hit.ref,
          workId,
          textId: hit.textId,
          kind: 'block',
          chapterIdx: cIdx,
          blockIdx: bIdx,
          place: `${chTitle} · ¶${bIdx + 1}`,
          title: `${bookTitle} · ${chTitle} · ¶${bIdx + 1}`,
          text: clipText(hit.snippet, 260),
          score: (hit.score || 1) + focusBonus,
        });
      };

      for (const hit of found) pushHit(hit);
      if (focusTerms.length > 0) {
        const focusHitsCount = rawEarlier.filter((h) => focusTerms.some((fn) => h.text.toLowerCase().includes(fn))).length;
        if (focusHitsCount === 0) {
          const focusFound = await runFind(focusTerms.join(' '), 6);
          for (const hit of focusFound) pushHit(hit, 10);
        }
      }
    }

    if (windowStartIdxInAnchorChap > 0 && !isRefExcluded(anchorChap.id, { textId: anchorChap.id, kind: 'text' })) {
      const matcher = askedFor(searchTerms.query);
      const maxSameChapIdx = anchorChapIdx === horizon.chapterIdx
        ? Math.min(windowStartIdxInAnchorChap - 1, horizon.blockIdx)
        : windowStartIdxInAnchorChap - 1;
      for (let i = 0; i <= maxSameChapIdx; i++) {
        const b = anchorBlocksArr[i];
        const ref = b?.id || `${anchorChap.id}:${b?.n ?? i + 1}`;
        if (includedRefs.has(ref) || leftOutSet.has(ref) || isRefExcluded(ref, { textId: anchorChap.id, kind: 'block' })) continue;
        const rawText = extractBlockText(b);
        if (!rawText) continue;
        const score = matcher.score(rawText);
        if (score <= 0) continue;
        const blkTitle = bookHeadings.length ? chapterTitleAt(anchorChap, i, ref) : anchorChapTitle;
        rawEarlier.push({
          ref,
          workId,
          textId: anchorChap.id,
          kind: 'block',
          chapterIdx: anchorChapIdx,
          blockIdx: i,
          place: `${blkTitle} · ¶${b?.n ?? i + 1}`,
          title: `${bookTitle} · ${blkTitle} · ¶${b?.n ?? i + 1}`,
          text: clipText(matcher.excerpt(rawText, 240), 260),
          score,
        });
      }
    }

    rawEarlier.sort((a, b) => (b.score - a.score) || comparePos(a, b));
    const perChapter = new Map();
    const multiChap = new Set(rawEarlier.map((x) => x.chapterIdx)).size > 1;
    for (const h of rawEarlier) {
      if (earlierHits.length >= MAX_EARLIER_HITS) break;
      const chapCount = perChapter.get(h.chapterIdx) || 0;
      if (multiChap && chapCount >= 2) continue;
      if (eChars + h.text.length > eBudget && earlierHits.length > 0) continue;
      perChapter.set(h.chapterIdx, chapCount + 1);
      eChars += h.text.length;
      earlierHits.push(h);
    }
    earlierHits.sort(comparePos);
  }

  // If Part E left unused room, let Part A pull additional chapter-so-far lines up to CAP_A (without colliding with Part E hits).
  const finalRoom = Math.min(Math.max(0, CAP_A - aChars), maxTotalChars - (aChars + bChars + cChars + dChars + eChars));
  if (finalRoom > 200) {
    const earlierRefSet = new Set(earlierHits.map((h) => h.ref));
    const cap = aChars + finalRoom;
    if (!isRefExcluded(anchorChap.id, { textId: anchorChap.id, kind: 'text' }) && !leftOutSet.has(anchorChap.id)) {
      for (let i = windowStartIdxInAnchorChap - 1; i >= 0; i--) {
        if (anchorChapIdx === horizon.chapterIdx && i > horizon.blockIdx) continue;
        const b = anchorBlocksArr[i];
        const ref = b?.id || `${anchorChap.id}:${b?.n ?? i + 1}`;
        if (passageBlockRefs.has(ref) || earlierRefSet.has(ref) || leftOutSet.has(ref) || isRefExcluded(ref, { textId: anchorChap.id, kind: 'block' })) continue;
        const rawText = extractBlockText(b, { withEmphasis: true });
        if (!rawText) continue;
        const text = clipBlock(rawText);
        if (aChars + text.length > cap) break;
        aChars += text.length;
        windowStartIdxInAnchorChap = i;
        const blkTitle = bookHeadings.length ? chapterTitleAt(anchorChap, i, ref) : anchorChapTitle;
        beforeBlocksReversed.push({
          ref,
          workId,
          textId: anchorChap.id,
          kind: 'block',
          title: `${bookTitle} · ${blkTitle} · ¶${b?.n ?? i + 1}`,
          chapterTitle: blkTitle,
          paragraphN: b?.n ?? i + 1,
          isAnchored: false,
          text,
        });
      }
    }
    pullFromPrevChap(cap);
  }

  const beforeBlocks = beforeBlocksReversed.reverse();

  // Unified outbound items list so `previewOutbound` & `recordOutbound` audit EVERY item that leaves.
  const contextItems = [
    ...beforeBlocks,
    ...passageBlocks,
    ...afterBlocks,
    ...partB.relevant,
    ...partB.otherQuestions,
    ...(storySoFar ? [{
      ref: workId,
      workId,
      kind: 'story-so-far',
      title: `${bookTitle} · Story so far`,
      text: storySoFar,
    }] : []),
    ...bookNotes,
    ...earlierHits,
  ];

  const sizes = {
    a: aChars,
    b: bChars,
    c: cChars,
    d: dChars,
    e: eChars,
    total: aChars + bChars + cChars + dChars + eChars,
  };

  const knows = buildKnowsReceipt({
    workId,
    horizon,
    mode: cleanMode,
    wholePage,
    anchorChap: { id: anchorChap.id, title: anchorChapTitle },
    anchorStartPos,
    anchorLeftOut,
    earlierThreads: partB.relevant,
    otherQuestions: partB.otherQuestions,
    storySoFar,
    bookNotes,
    earlierHits,
    sizes,
  });
  const anchorOnlyLeftOut = anchorLeftOut && (
    isExplain
      ? passageBlocks.length === 0
      : (beforeBlocks.length === 0 && passageBlocks.length === 0 && afterBlocks.length === 0 && bookNotes.length === 0 && earlierHits.length === 0 && !storySoFar)
  );

  return {
    isBook: true,
    mode: cleanMode,
    wholePage,
    workId,
    bookTitle,
    bookAuthor,
    anchorChapTitle,
    anchorParagraphN,
    horizonChapTitle,
    horizonParagraphN,
    title: [bookTitle, anchorChapTitle].filter(Boolean).join(' · '),
    spec: explainSpec,
    horizon,
    horizonChapter,
    chapters,
    chaptersUpToHorizon,
    beforeBlocks,
    passageBlocks,
    afterBlocks,
    ...(pageOmittedCount > 0 ? {
      pageCut: {
        omittedCount: pageOmittedCount,
        firstOmittedRef: pageFirstOmittedRef,
        lastOmittedRef: pageLastOmittedRef,
        omittedRefs: pageOmittedRefs,
        totalOnPage: passageBlocks.length + pageOmittedCount,
      },
    } : {}),
    earlierThreads: partB.relevant,
    otherQuestions: partB.otherQuestions,
    storySoFar,
    storyMatchesHorizon,
    bookNotes,
    earlierHits,
    blocks: [...beforeBlocks, ...passageBlocks, ...afterBlocks],
    contextItems,
    searchTerms,
    anchorRef: anchorStartPos.blockId || anchorChap.id,
    sizes,
    knows,
    anchorLeftOut,
    anchorOnlyLeftOut,
    anchorLeftOutItem,
    leftOutRefs: [...leftOutSet],
    gatherMs: Math.round((performance.now() - t0) * 10) / 10,
  };
  });
}
