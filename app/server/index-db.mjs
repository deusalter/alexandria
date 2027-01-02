import { displayBook, displayChapter } from './book-title.mjs';
import { detectBookHeadings, displayHeadingTitle, needsHeadingDetection } from './book-headings.mjs';
import { splitParagraphs } from './paragraphs.mjs';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { entryTitle, parseFrontMatter } from './front-matter.mjs';
import { EventEmitter } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { Worker } from 'node:worker_threads';
import { annotationRevision, slugify, todayIso, wordCount } from './fs-atomic.mjs';
import { askedBy, stateOf, takeWriter } from './writers.mjs';
import { apart, bare, withJoined } from './bare.mjs';
import { notePlace } from './passage-blocks.mjs';
import { span } from '../ui/reader/annotation-ranges.js';
import { UNSPACED } from '../ui/js/match.js';
import { nameOfNote, parseMarkdown } from './notes/markdown.mjs';
import { knownIndexedNotePaths } from './notes/index-db.mjs';
import { wordsOnly } from '../ui/js/mind/drawing-read.js';
import { safePath } from './notes/safe-names.mjs';
import { discoverUnlistedChapters, fileNameKey, fileOwners, formatChapterId, numberInName } from './manuscripts/paths.mjs';
import { parsePlan } from './manuscripts/plans.mjs';
import { FIRST, numberingOf } from './manuscripts/chapter-numbers.mjs';
import { inspectPlansDirAt, listSafePlanFiles, recoverPendingPlanRenames } from './manuscripts/chapter-ties.mjs';
import { wordsIn } from '../ui/studio/count.js';
import { buildSiblingLookup, detectCloudPlaceholder, isSyncTempFile, parseConflictFilename } from './sync/names.mjs';
import { AGENT_DISPLAY_NAME } from './agents/names.mjs';
import { copiesLeftAlone, copyIn, copyOfChapter, copyOfEntry, copyOfNote, copyOfNoteOnDisk, entriesInOrder, giveIds, isKeptFromObsidian, knownPeerMachines, naturalSort } from './sync/pages.mjs';
export { naturalSort };
import { invalidateSyncCache, reconcileSyncArchive } from './sync/engine.mjs';
import { isWaitingIdenticalCopy } from './sync/identical-hold.mjs';
import { clearUnreadableFile, isUnreadableFileError, noteUnreadableFile } from './sync/unreadable.mjs';
import { noteArchiveOpeningSync } from './sync/archive-meta.mjs';
import { notifySourceFileChanged } from './runtime-hooks.mjs';
import { isAnswering } from './agents/going-on.mjs';
import { wordsOn } from '../ui/js/mind/words-on.js';
import { madeOf } from './sync/made.mjs';
import { watchFolder, watchTree } from './watch-tree.mjs';
import { extractChapterTerms, GRAPH_CACHE_VERSION } from './graph-real.mjs';
import { deterministicShelfStyle, inspectCoverOnDisk, isMetaSpineChosen } from './import/common.mjs';

export const SCHEMA_VERSION = 17; // per-chapter body page-shape stats incl. letters, quotes, speeches, tables, and picture margins

/** Exact ISO timestamp of the last completed agent answer in a conversation, for ordering across replies and computers. */
function answeredAtOf(s) {
  let best = '';
  let bestMs = -Infinity;
  const take = (v) => {
    if (typeof v !== 'string') return;
    const t = v.trim();
    if (!t) return;
    const ms = t.includes('T') ? Date.parse(t) : Date.parse(t + 'T00:00:00.000Z');
    if (Number.isFinite(ms)) {
      if (ms > bestMs || (ms === bestMs && t > best)) { bestMs = ms; best = t; }
    } else if (!best || t > best) {
      best = t;
    }
  };
  if (Array.isArray(s.turns)) {
    for (const t of s.turns) {
      if (!t || t.by === 'you' || t.status === 'failed' || t.status === 'streaming') continue;
      const hasBody = (typeof t.text === 'string' && t.text.trim()) || (Array.isArray(t.claims) && t.claims.length > 0);
      if (!hasBody) continue;
      take(t.at || t.date);
    }
  }
  if (!best && Array.isArray(s.followups)) {
    for (const f of s.followups) {
      if (!f || f.who === 'you' || !(typeof f.text === 'string' && f.text.trim())) continue;
      take(f.at || f.date);
    }
  }
  if (!best) take(s.answeredAt || s.updatedAt || s.createdAt);
  return best;
}

/** Where two agents disagree first, in the last answers there are: { by, text, against }. Null when they do not. */
function partingOf(s) {
  const turns = Array.isArray(s.turns) ? s.turns : [];
  const asked = turns.findLastIndex((t, i) => t?.by === 'you' && turns.slice(i + 1).some((x) => x?.status === 'done' && x.by !== 'you'));
  for (const t of turns.slice(asked + 1)) {
    for (const c of t?.by !== 'you' && Array.isArray(t?.claims) ? t.claims : []) {
      const word = wordsOn(c).find((w) => w.stance === 'disagree');
      if (word) return { by: safeToString(t.by), text: safeToString(c.text), against: safeToString(word.by) };
    }
  }
  return null;
}
/** What was said after the first question, each paragraph under the name of the one who said it: never one's words as the word of both. */
function saidByTwo(s) {
  const turns = Array.isArray(s.turns) ? s.turns : [];
  const line = (by, text) => (text ? `${by === 'you' ? 'You' : AGENT_DISPLAY_NAME[by] || by}: ${safeToString(text)}` : null);
  const first = turns.findIndex((t) => t?.by === 'you');
  return turns.slice(first + 1).flatMap((t) => (t?.by === 'you'
    ? [line('you', t.text)]
    : (Array.isArray(t?.claims) ? t.claims : []).flatMap((c) => [line(t.by, c?.text), ...wordsOn(c).map((w) => line(w.by, w.why))]))).filter(Boolean);
}
/** The last question and what came of it, when an answer to it was stopped or failed, or is still coming: { from: which turn it is, turns }. */
function brokeOff(s) {
  const turns = Array.isArray(s.turns) ? s.turns : [], from = turns.findLastIndex((t) => t?.by === 'you'), last = turns.slice(from);
  if (from < 0 || !last.some((t) => ['stopped', 'failed', 'streaming'].includes(t?.status))) return null;
  return { from, turns: last.filter(Boolean).map((t) => ({ by: safeToString(t.by), text: safeToString(t.text), status: safeToString(t.status) || 'done' })) };
}
/** An answer that nobody is giving any more was broken off: the app ended before it could be said. */
function nowOrNever(archiveDir, s) {
  if (!s?.broke?.turns?.some((t) => t.status === 'streaming') || isAnswering(archiveDir, s.id)) return s;
  return { ...s, broke: { ...s.broke, turns: s.broke.turns.map((t) => (t.status === 'streaming' ? { ...t, status: 'stopped' } : t)) } };
}
export const INDEX_DIR_NAME = '.alexandria';
export const INDEX_FILE_NAME = 'index.db';


const AGENT_IDS = ['claude', 'codex', 'antigravity'];
const MEMORY_DIRS = ['memory/yours', 'memory/her'];
const LINKED_NOTE_EXTS = new Set(['.md', '.txt']);

const SPINE_PALETTE = [
  '#3d4c53', '#6b443a', '#4a5a49', '#5c4f63',
  '#7a5b3e', '#3b4958', '#6e3e3e', '#4f5d52',
  '#594c3f', '#484e5e', '#715044', '#3e544f',
  '#634852', '#52503e', '#44535c', '#6b563c',
];

const HEIGHT_BY_FORMAT = {
  'trade paperback': 229,
  paperback: 198,
  'small hardback': 178,
  hardback: 234,
  'slim hardback': 190,
  folio: 330,
  boxed: 250,
  'slim paperback': 190,
  pamphlet: 210,
  scans: 297,
  epub: 216,
};

const STAT_CONCURRENCY = 64;
const BOOK_BATCH_SIZE = 16;
const CHAPTER_TX_SLICE = 6;
const MAX_SYNC_SLICE_MS = 12;
const ASYNC_BLOCK_READ_BATCH = 16;
const COLD_HEADSTART_MS = 35;
const SWEEP_TELLS_EVERY_MS = 2000;
const WATCH_DEBOUNCE_MS = 50;
const FLUSH_MOST_MS = 150; // how long a request that writes waits for what changed before it
const BROUGHT_AT_ONCE = 60; // files a request that runs for long brings are taken in by so many, and others come in between
// A request writes its files one after the other: for this long the watcher leaves them to it. An agent may think for
// minutes, and what others write meanwhile is not to wait for that.
const LEAVE_TO_REQUEST_MS = 2_000;

function yieldEventLoop() {
  return new Promise((resolve) => setImmediate(resolve));
}

// ---------- Safe SQLite parameter coercion ----------

function safeToString(v, fallback = '') {
  if (typeof v === 'string') return v;
  if (v === undefined || v === null) return fallback;
  if (typeof v === 'number' || typeof v === 'boolean' || typeof v === 'bigint') return String(v);
  try {
    return String(v);
  } catch {
    return fallback;
  }
}

function sqlStr(v, fallback = '') {
  if (typeof v === 'string') return v;
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  return fallback;
}

function parseCachedJson(raw) {
  try {
    return JSON.parse(raw);
  } catch (err) {
    const ce = new Error(`Corrupt cached JSON in index: ${err && err.message ? err.message : err}`);
    ce.isCacheCorrupt = true;
    throw ce;
  }
}

/** Keep only the entries in these lists of a record: a file written by hand or by an agent may hold a `null` among them. */
function onlyEntries(record, ...lists) {
  for (const key of lists) {
    if (Array.isArray(record?.[key])) record[key] = record[key].filter((x) => x && typeof x === 'object' && !Array.isArray(x));
  }
  return record;
}
const cachedBook = (json) => onlyEntries(parseCachedJson(json), 'passages');
export const cachedManuscript = (json) => onlyEntries(parseCachedJson(json), 'parts', 'characters');
export const cachedAgentWork = (json) => onlyEntries(parseCachedJson(json), 'evidence', 'history', 'revisions', 'sources');
export const cachedQuestion = (json) => {
  const s = onlyEntries(parseCachedJson(json), 'followups');
  onlyEntries(s.residue, 'crossrefs');
  return s;
};

function sqlNullableStr(v) {
  if (v === undefined || v === null) return null;
  return sqlStr(v, null);
}

function sqlInt(v, fallback = 0) {
  if (typeof v === 'number' && Number.isFinite(v)) return Math.trunc(v);
  return fallback;
}

function sqlNullableInt(v) {
  if (typeof v === 'number' && Number.isFinite(v)) return Math.trunc(v);
  return null;
}

function sqlReal(v, fallback = 0) {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  return fallback;
}

// ---------- Pure normalization helpers ----------

export function fnv1a(str) {
  let h = 2166136261;
  const s = String(str || '');
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function computeAuthorSort(author) {
  const s = String(author || '').trim();
  if (!s) return 'Unknown';
  if (s.includes(',')) return s;
  const parts = s.split(/\s+/);
  if (parts.length <= 1) return s;
  return `${parts[parts.length - 1]}, ${parts.slice(0, -1).join(' ')}`;
}

export function computeShortTitle(title) {
  const s = String(title || '').trim();
  if (!s) return 'Untitled';
  const short = s.split(/[;:(]/)[0].replace(/,\s*$/, '').trim();
  return short || s;
}

export { splitParagraphs };

export { parseFrontMatter };

export function normalizeBlocksAndFootnotes(textId, rawBlocks, rawFootnotes) {
  const footnotes = (Array.isArray(rawFootnotes) ? rawFootnotes : [])
    .filter((f) => f && typeof f === 'object')
    .map((f, idx) => {
      const paragraphs = Array.isArray(f.paragraphs)
        ? f.paragraphs.map((p) => safeToString(p))
        : (f.text != null ? splitParagraphs(safeToString(f.text)) : []);
      const {
        id: _fId, mark: _fMark, block: _fBlock, paragraphs: _fParas, text: _fText,
        ...extraFn
      } = f;
      return {
        ...extraFn,
        id: typeof f.id === 'string' && f.id ? f.id : `${textId}:fn${idx + 1}`,
        mark: f.mark != null ? safeToString(f.mark, String(idx + 1)) : String(idx + 1),
        block: f.block || null,
        paragraphs,
        ...(f.em ? { em: f.em } : {}),
      };
    });

  const fnByBlock = new Map();
  for (const fn of footnotes) {
    if (fn.block) {
      if (!fnByBlock.has(fn.block)) fnByBlock.set(fn.block, []);
      fnByBlock.get(fn.block).push(fn.id);
    }
  }

  const blocks = (Array.isArray(rawBlocks) ? rawBlocks : [])
    .filter((b) => b && typeof b === 'object')
    .map((b, idx) => {
      const n = b.n != null ? b.n : idx + 1;
      const id = typeof b.id === 'string' && b.id ? b.id : `${textId}:${n}`;
      const linkedFns = fnByBlock.get(id) || (Array.isArray(b.fn) ? b.fn : []);
      const {
        id: _bId, n: _bN, type: _bType, kind: _bKind, text: _bText, lines: _bLines,
        speaker: _bSpeaker, em: _bEm, fn: _bFn,
        ...extraBlock
      } = b;

      if (b.kind === 'verse' || b.type === 'stanza') {
        const lines = Array.isArray(b.lines)
          ? b.lines.map((l, li) => (typeof l === 'string' ? { n: li + 1, text: l } : { n: l && l.n != null ? l.n : li + 1, text: safeToString(l && l.text), ...(l && l.indent ? { indent: l.indent } : {}) }))
          : safeToString(b.text).split('\n').map((t, li) => ({ n: li + 1, text: t }));
        const text = b.text != null ? safeToString(b.text) : lines.map((l) => l.text).join('\n');
        return {
          ...extraBlock,
          id,
          n,
          type: 'stanza',
          kind: 'verse',
          text,
          lines,
          ...(b.em ? { em: b.em } : {}),
          ...(linkedFns.length ? { fn: linkedFns } : {}),
        };
      }

      if (b.type === 'speech') {
        return {
          ...extraBlock,
          id,
          n,
          type: 'speech',
          kind: b.kind || 'p',
          speaker: safeToString(b.speaker),
          text: safeToString(b.text),
          ...(b.em ? { em: b.em } : {}),
          ...(linkedFns.length ? { fn: linkedFns } : {}),
        };
      }

      return {
        ...extraBlock,
        id,
        n,
        type: b.type || 'para',
        kind: b.kind || 'p',
        text: safeToString(b.text),
        ...(b.em ? { em: b.em } : {}),
        ...(linkedFns.length ? { fn: linkedFns } : {}),
      };
    });

  return { blocks, footnotes };
}

function normalizeAgentEntry(agentId, category, entry, idx, usedIds = null) {
  const kindMap = {
    understanding: 'understanding',
    interpretations: 'interpretation',
    interpretation: 'interpretation',
    hypotheses: 'hypothesis',
    hypothesis: 'hypothesis',
    research: 'research',
  };
  const singularKind = kindMap[category] || 'understanding';
  const prefix = { claude: 'cl', codex: 'cx', antigravity: 'ag' }[agentId] || agentId.slice(0, 2);
  const kindChar = { understanding: 'u', interpretation: 'i', hypothesis: 'h', research: 'r' }[singularKind] || 'u';
  let id = (typeof entry.id === 'string' && entry.id.trim()) ? entry.id.trim() : '';
  if (!id) {
    let n = idx + 1;
    id = `${prefix}-${kindChar}-${String(n).padStart(2, '0')}`;
    while (usedIds && usedIds.has(id)) {
      n += 1;
      id = `${prefix}-${kindChar}-${String(n).padStart(2, '0')}`;
    }
  }
  if (usedIds) usedIds.add(id);

  if (singularKind === 'understanding') {
    return {
      ...entry,
      id,
      agent: agentId,
      kind: 'understanding',
      title: entry.title || 'Observation',
      text: entry.text || '',
      updated: entry.updated || entry.date || todayIso(),
      revisions: Array.isArray(entry.revisions) ? entry.revisions : [],
    };
  }
  if (singularKind === 'interpretation') {
    return {
      ...entry,
      id,
      agent: agentId,
      kind: 'interpretation',
      target: entry.target || null,
      title: entry.title || 'Reading',
      text: entry.text || '',
      date: entry.date || todayIso(),
      confidence: typeof entry.confidence === 'number' ? entry.confidence : 0.5,
    };
  }
  if (singularKind === 'hypothesis') {
    return {
      ...entry,
      id,
      agent: agentId,
      kind: 'hypothesis',
      claim: entry.claim || entry.title || '',
      confidence: typeof entry.confidence === 'number' ? entry.confidence : 0.5,
      status: entry.status || 'open',
      created: entry.created || entry.date || todayIso(),
      evidence: Array.isArray(entry.evidence) ? entry.evidence : [],
      history: Array.isArray(entry.history) ? entry.history : [],
      ...(entry.human ? { human: entry.human } : {}),
    };
  }
  return {
    ...entry,
    id,
    agent: agentId,
    kind: 'research',
    question: entry.question || entry.title || '',
    date: entry.date || todayIso(),
    summary: entry.summary || entry.text || '',
    findings: Array.isArray(entry.findings) ? entry.findings : [],
    sources: Array.isArray(entry.sources) ? entry.sources : [],
  };
}

function bucketForEntry(entry, filename) {
  const raw = String(entry?.kind || '').toLowerCase();
  if (raw === 'understanding') return 'understanding';
  if (raw === 'interpretation' || raw === 'interpretations') return 'interpretations';
  if (raw === 'hypothesis' || raw === 'hypotheses') return 'hypotheses';
  if (raw === 'research') return 'research';

  const base = path.basename(filename, '.jsonl').toLowerCase();
  if (base.includes('interpret')) return 'interpretations';
  if (base.includes('hypothes')) return 'hypotheses';
  if (base.includes('research')) return 'research';
  return 'understanding';
}

function extractPlainBlocksText(blocks, footnotes) {
  const parts = [];
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    if (b.lines) {
      parts.push(b.lines.map((l) => l.text).join('\n'));
    } else if (b.text) {
      parts.push(b.text);
    }
    if (b.caption) parts.push(safeToString(b.caption));
    if (b.alt) parts.push(safeToString(b.alt));
    if (b.attribution) parts.push(safeToString(b.attribution));
    if (Array.isArray(b.headers) && b.headers.length) parts.push(b.headers.map((x) => safeToString(x)).join(' '));
    if (Array.isArray(b.rows)) {
      for (const row of b.rows) {
        if (Array.isArray(row)) parts.push(row.map((x) => safeToString(x)).join(' '));
      }
    }
  }
  for (let i = 0; i < footnotes.length; i++) {
    const fn = footnotes[i];
    if (fn.paragraphs && fn.paragraphs.length) {
      parts.push(fn.paragraphs.join('\n'));
    }
  }
  return parts.join('\n\n');
}

function coverFileOfMeta(meta) {
  const c = meta?.cover;
  const f = typeof c === 'string' ? c : (c && typeof c.file === 'string' ? c.file : null);
  return f && !f.includes('/') && !f.includes('\\') ? f : null;
}

function normalizeWorkRecord(dirName, meta, totalWorkWords, coverInfo = null) {
  // Every catalogue reader sees the same labels. raw_meta_json retains the exact import.
  meta = displayBook(meta);
  const workId = typeof meta.id === 'string' && meta.id ? meta.id : dirName;
  const h = fnv1a(workId);
  const title = typeof meta.title === 'string' && meta.title ? meta.title : dirName;
  const author = typeof meta.author === 'string' && meta.author ? meta.author : 'Unknown';
  const format = typeof meta.format === 'string' && meta.format ? meta.format : 'paperback';
  const pages = typeof meta.pages === 'number' && Number.isFinite(meta.pages)
    ? meta.pages
    : (totalWorkWords > 0 ? Math.max(16, Math.round(totalWorkWords / 280)) : 200);
  const baseHeight = HEIGHT_BY_FORMAT[String(format).toLowerCase()] || 216;
  const heightMm = typeof meta.heightMm === 'number' && Number.isFinite(meta.heightMm) ? meta.heightMm : baseHeight + (h % 9) - 4;
  const spineMm = typeof meta.spineMm === 'number' && Number.isFinite(meta.spineMm)
    ? meta.spineMm
    : (format === 'scans' ? 0 : Math.max(8, Math.min(64, Math.round(pages * 0.055 + 4))));
  const spineColor = typeof meta.spineColor === 'string' && meta.spineColor ? meta.spineColor : SPINE_PALETTE[h % SPINE_PALETTE.length];
  const chosen = isMetaSpineChosen(meta);
  const yearNum = typeof meta.year === 'number' && Number.isFinite(meta.year)
    ? meta.year
    : (meta.year != null && meta.year !== '' && typeof meta.year !== 'boolean' && !Number.isNaN(Number(meta.year)) ? Number(meta.year) : null);
  const yearLabel = typeof meta.yearLabel === 'string' && meta.yearLabel.trim()
    ? meta.yearLabel.trim()
    : (yearNum != null ? (yearNum < 0 ? `${-yearNum} BC` : String(yearNum)) : '');
  const passages = Array.isArray(meta.passages) ? meta.passages : [];

  const extraMeta = {};
  for (const key of [
    'cover', 'binding', 'guide', 'description', 'collections', 'tags', 'titleEdited', 'shortEdited', 'coverSpineColor', 'chosenSpineColor', 'coverEdgeColor', 'sourceFormat', 'sourceFilename', 'sourceHash',
    'sourceUrl', 'siteName', 'published', 'fetchedAt', 'addedAt',
    'fingerprint', 'dir', 'toc', 'startTextId', 'pageCount', 'scanned',
    'hasTextLayer', 'pageSizes', 'machineReading', 'ocr', 'ocrProgress', 'addedLater', 'moved', 'scanMended',
  ]) {
    if (meta[key] !== undefined) extraMeta[key] = meta[key];
  }
  if (chosen) {
    extraMeta.spineColorEdited = true;
  } else {
    delete extraMeta.chosenSpineColor;
  }
  if (extraMeta.cover && coverInfo?.hash) {
    extraMeta.cover = typeof extraMeta.cover === 'string'
      ? { file: extraMeta.cover, hash: coverInfo.hash }
      : { ...extraMeta.cover, hash: coverInfo.hash };
  }
  if (coverInfo && coverInfo.decoded) {
    extraMeta.coverEdgeColor = coverInfo.edgeColor;
  }
  const detColor = deterministicShelfStyle(workId, title, pages).spineColor;
  const edgeHex = typeof extraMeta.coverEdgeColor === 'string' && /^#[0-9a-f]{6}$/i.test(extraMeta.coverEdgeColor)
    ? extraMeta.coverEdgeColor.toLowerCase()
    : null;
  const coverStoredHex = typeof meta.coverSpineColor === 'string' && /^#[0-9a-f]{6}$/i.test(meta.coverSpineColor)
    ? meta.coverSpineColor.toLowerCase()
    : null;
  const arrivalSpineColor = edgeHex || (extraMeta.coverEdgeColor === null ? detColor : (coverStoredHex || detColor));

  return {
    id: workId,
    title,
    short: (typeof meta.short === 'string' && meta.short) || computeShortTitle(title),
    ...(meta.subtitle ? { subtitle: meta.subtitle } : {}),
    ...(meta.originalTitle ? { originalTitle: meta.originalTitle } : {}),
    author,
    authorSort: (typeof meta.authorSort === 'string' && meta.authorSort) || computeAuthorSort(author),
    year: yearNum,
    yearLabel,
    translator: meta.translator ?? null,
    translationYear: meta.translationYear ?? null,
    language: (typeof meta.language === 'string' && meta.language) || 'English',
    originalLanguage: (typeof meta.originalLanguage === 'string' && meta.originalLanguage) || (typeof meta.language === 'string' && meta.language) || 'English',
    kind: (typeof meta.kind === 'string' && meta.kind) || 'book',
    subjects: Array.isArray(meta.subjects) ? meta.subjects : [],
    motifs: Array.isArray(meta.motifs) ? meta.motifs : [],
    acquired: (typeof meta.acquired === 'string' && meta.acquired) || todayIso(),
    lastOpened: meta.lastOpened ?? null,
    status: (typeof meta.status === 'string' && meta.status) || 'reading',
    progress: typeof meta.progress === 'number' && Number.isFinite(meta.progress) ? meta.progress : 0,
    timesRead: typeof meta.timesRead === 'number' && Number.isFinite(meta.timesRead) ? meta.timesRead : 0,
    annotationCount: 0,
    annotationsInCorpus: 0,
    note: typeof meta.note === 'string' ? meta.note : '',
    edition: (typeof meta.edition === 'string' && meta.edition) || 'EPUB',
    pages,
    format,
    heightMm,
    spineMm,
    spineColor,
    arrivalSpineColor,
    rights: (typeof meta.rights === 'string' && meta.rights) || 'personal copy',
    quotable: meta.quotable !== undefined ? Boolean(meta.quotable) : true,
    textSource: meta.textSource ?? null,
    anchorTexts: [],
    passages,
    ...extraMeta,
  };
}

function normalizeTextRecord(workMeta, dirName, fileName, seq, ch) {
  const workId = typeof workMeta.id === 'string' && workMeta.id ? workMeta.id : dirName;
  const title = typeof workMeta.title === 'string' && workMeta.title ? workMeta.title : dirName;
  const author = typeof workMeta.author === 'string' && workMeta.author ? workMeta.author : 'Unknown';
  const chNum = typeof ch.n === 'number' && Number.isFinite(ch.n) ? ch.n : seq + 1;
  const slugPart = workId.replace(/^w-/, '');
  const textId = typeof ch.id === 'string' && ch.id ? ch.id : `t-${slugPart}-${chNum}`;
  const { blocks, footnotes } = normalizeBlocksAndFootnotes(textId, ch.blocks, ch.footnotes);

  const paragraphs = blocks.filter((b) => b.type === 'para').length;
  const speeches = blocks.filter((b) => b.type === 'speech').length;
  const stanzas = blocks.filter((b) => b.type === 'stanza').length;
  const lines = blocks.reduce((acc, b) => acc + (b.lines ? b.lines.length : 0), 0);
  const words = typeof ch.words === 'number' && Number.isFinite(ch.words)
    ? ch.words
    : blocks.reduce((acc, b) => acc + wordCount(b.lines ? b.lines.map((l) => l.text) : b.text), 0);
  const chars = typeof ch.chars === 'number' && Number.isFinite(ch.chars)
    ? ch.chars
    : blocks.reduce((acc, b) => acc + (b.lines ? b.lines.map((l) => l.text).join('\n').length : String(b.text || '').length), 0);

  const form = (typeof ch.form === 'string' && ch.form) || (stanzas > 0 && paragraphs === 0 ? 'verse' : speeches > 0 && paragraphs === 0 ? 'dialogue' : 'prose');
  const workShort = (typeof workMeta.short === 'string' && workMeta.short) || computeShortTitle(title);
  ch = displayChapter(ch, workMeta);
  const textTitle = (typeof ch.title === 'string' && ch.title) || `Chapter ${chNum}`;
  const textLabel = (typeof ch.label === 'string' && ch.label) || textTitle;
  let textShort = (typeof ch.short === 'string' && ch.short) || `ch. ${chNum}`;
  if (workShort && textShort.startsWith(`${workShort} · `)) {
    textShort = textShort.slice(workShort.length + 3);
  } else if (typeof ch.label === 'string' && ch.label && textShort.endsWith(` · ${ch.label}`)) {
    textShort = ch.label;
  } else if (typeof workMeta.originalTitle === 'string' && workMeta.originalTitle) {
    const origShort = computeShortTitle(workMeta.originalTitle);
    if (origShort && textShort.startsWith(`${origShort} · `)) {
      textShort = textShort.slice(origShort.length + 3);
    }
  }

  const extraText = {};
  for (const key of [
    'matter', 'depth', 'tocPath', 'dir', 'lang', 'titlePage',
    'pageStart', 'pageEnd', 'pageLabelStart', 'pageLabelEnd',
    'partHeading',
  ]) {
    if (ch[key] !== undefined) extraText[key] = ch[key];
  }
  {
    // Match reader/set.js cutVerse() so long wrapped verse lines (e.g. Leaves of Grass) are joined before counting.
    const CV_FULL = 60, CV_SMALL = /^\s*[^\p{L}]?\p{Ll}/u;
    const cvText = (l) => (typeof l === 'string' ? l : (l?.text || ''));
    const cvIn = (l) => (typeof l === 'object' && l?.indent) || 0;
    const cvOver = (ls) => {
      const out = [];
      for (let i = 1; i < ls.length; i++) {
        const is = cvIn(ls[i]), was = cvIn(ls[i - 1]);
        if (is > was || (is && is === was && out.includes(i - 1))) {
          const nextW = /^\S*/.exec(cvText(ls[i]).trim())[0].length;
          if (cvText(ls[i - 1]).length + 1 + nextW > CV_FULL) out.push(i);
        }
      }
      return out;
    };
    let cvSet = 0, cvOverN = 0, cvLow = 0;
    for (const b of blocks) {
      if (Array.isArray(b?.lines)) {
        const cut = cvOver(b.lines);
        cvOverN += cut.length;
        cvLow += cut.filter((idx) => CV_SMALL.test(cvText(b.lines[idx]))).length;
        cvSet += b.lines.filter((l, idx) => idx && cvIn(l) > cvIn(b.lines[idx - 1])).length;
      }
    }
    const isCutVerse = cvLow > 0 && cvOverN >= cvSet * 0.8;
    const cvGoesOver = (ls) => new Set(cvOver(ls).filter((idx) => CV_SMALL.test(cvText(ls[idx])) || !/[.,;:!?—–][”’"')\]]*\s*$/u.test(cvText(ls[idx - 1]))));

    let bodyChars = 0, bodyParas = 0, bodyStanzas = 0, bodyVerseLines = 0, vWrap50 = 0, vWrap64 = 0;
    let bodyHeadings = 0, bodyPictures = 0, bodyBreaks = 0, bodyTableRows = 0, bodyPicPct = 0, extraFixedLines = 0;
    for (let i = 0; i < blocks.length; i++) {
      const b = blocks[i];
      if (!b || b.duplicateTitle) continue;
      if (b.kind === 'h') {
        bodyHeadings++;
      } else if (b.kind === 'break') {
        bodyBreaks++;
      } else if (b.picture || b.kind === 'image' || b.kind === 'fig' || b.kind === 'pdf-page') {
        bodyPictures++;
        if (b.width > 0 && b.height > 0) {
          const picW = b.kind === 'pdf-page' && b.picture ? b.width * 1.4 : b.width;
          const form = b.width / b.height;
          const estW = Math.min(600, picW, 740 * form);
          const estH = estW / form + (b.caption ? 38 : 0) + 64;
          bodyPicPct += estH >= 640 ? 100 : Math.max(24, Math.round((estH / 800) * 100));
        } else {
          bodyPicPct += 76;
        }
      } else if (b.kind === 'table' || Array.isArray(b.rows)) {
        const hdrs = Array.isArray(b.headers) ? b.headers : [];
        const rows = Array.isArray(b.rows) ? b.rows : [];
        const allRows = [...hdrs, ...rows];
        if (!allRows.length) {
          bodyTableRows += 2;
        } else {
          for (const r of allRows) {
            bodyTableRows += 1;
            const cells = Array.isArray(r) ? r : [r];
            const rowChars = cells.reduce((s, c) => s + String(c ?? '').length + 2, 0);
            if (rowChars > 68) bodyTableRows += Math.ceil(rowChars / 68) - 1;
          }
        }
        extraFixedLines += 2 + (b.caption ? 1 : 0);
      } else if (b.kind === 'verse' || b.type === 'stanza' || Array.isArray(b.lines)) {
        bodyStanzas++;
        const ls = Array.isArray(b.lines) ? b.lines : [{ text: b.text || '' }];
        const joined = [];
        const over = isCutVerse && Array.isArray(b.lines) ? cvGoesOver(b.lines) : null;
        for (let k = 0; k < ls.length; k++) {
          const s = cvText(ls[k]);
          if (over?.has(k) && joined.length) {
            joined[joined.length - 1] += ' ' + s.trim();
          } else {
            joined.push(s);
          }
        }
        for (let k = 0; k < joined.length; k++) {
          const s = joined[k];
          if (!s.trim()) continue;
          bodyVerseLines++;
          if (s.length > 50) vWrap50 += Math.ceil((s.length - 50) / 45);
          if (s.length > 64) vWrap64 += Math.ceil((s.length - 64) / 59);
        }
      } else if (b.kind === 'letter') {
        const rawLines = String(b.text || '').split('\n');
        const trimmedSet = new Set(rawLines.map((l) => l.trim()).filter(Boolean));
        const pushLetterLine = (t) => {
          if (t.length <= 40) {
            extraFixedLines += 1;
          } else {
            bodyParas++;
            bodyChars += Math.round(t.length * 1.06);
          }
        };
        for (const l of rawLines) {
          const t = l.trim();
          if (!t) { extraFixedLines += 1; continue; }
          pushLetterLine(t);
        }
        for (const key of ['dateline', 'salutation', 'signature']) {
          for (const v of String(b[key] || '').split('\n').map((l) => l.trim()).filter(Boolean)) {
            if (!trimmedSet.has(v)) pushLetterLine(v);
          }
        }
        extraFixedLines += 1.5;
      } else if (b.kind === 'quote' || b.type === 'blockquote') {
        bodyParas++;
        bodyChars += Math.round(String(b.text || '').length * 1.05);
        extraFixedLines += 1 + (b.attribution ? 1 : 0);
      } else if (b.kind === 'speech') {
        const sp = (b.speaker ? String(b.speaker) + ' ' : '') + String(b.text || '');
        bodyParas++;
        bodyChars += Math.round(sp.length * 1.04);
      } else {
        bodyParas++;
        bodyChars += String(b.text || '').length;
      }
    }
    const ps = [bodyChars, bodyParas, bodyStanzas, bodyVerseLines, vWrap50, vWrap64, bodyHeadings, bodyPictures, bodyBreaks, bodyTableRows, bodyPicPct, Math.round(extraFixedLines)];
    while (ps.length > 2 && ps[ps.length - 1] === 0) ps.pop();
    extraText.ps = ps;
  }

  // Collect only non-standard block/footnote IDs (standard `${textId}:${n}` and `${textId}:fn${k}` resolve via `texts` PK)
  const customRefs = [];
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    if (!b.id.startsWith(`${textId}:`) || /^fn/i.test(b.id.slice(textId.length + 1))) {
      customRefs.push({ targetId: b.id, targetType: 'block' });
    }
  }
  for (let i = 0; i < footnotes.length; i++) {
    const fn = footnotes[i];
    if (!fn.id.startsWith(`${textId}:fn`)) {
      customRefs.push({ targetId: fn.id, targetType: 'footnote' });
    }
  }

  return {
    id: textId,
    workId,
    dirName,
    fileName,
    seq,
    n: chNum,
    title: textTitle,
    label: textLabel,
    short: textShort,
    form,
    author: (typeof ch.author === 'string' && ch.author) || author,
    translator: ch.translator ?? workMeta.translator ?? null,
    source: ch.source || workMeta.textSource || { name: (typeof workMeta.edition === 'string' && workMeta.edition) || 'EPUB', ebook: null, url: null },
    words,
    chars,
    blockCount: blocks.length,
    paragraphs,
    speeches,
    stanzas,
    lines,
    blocks,
    footnotes,
    extra: extraText,
    customRefs,
  };
}

// ---------- Linked notes parser (memory/notes/**) ----------

function parseLinkedNoteContent(relPath, ext, raw, mtimeMs) {
  const fileName = path.posix.basename(relPath);
  const folder = path.posix.dirname(relPath) === '.' ? '' : path.posix.dirname(relPath);
  const stem = ext ? fileName.slice(0, -ext.length) : fileName;

  let fm = {};
  let body = wordsOnly(String(raw || ''), { links: true });
  if (ext === '.md') {
    const parsed = parseFrontMatter(body);
    fm = parsed.fm;
    body = parsed.body;
  }

  const headings = [];
  const blocks = [];
  const tasks = [];
  const rawLinks = [];
  const inlineTags = new Set();

  let inFence = false;
  let codeBlocks = 0;
  let tables = 0;
  let callouts = 0;
  let footnotes = 0;
  let highlights = 0;

  const lines = body.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lineNo = i + 1;
    const trimmed = line.trim();

    if (/^(`{3,}|~{3,})/.test(trimmed)) {
      if (!inFence) codeBlocks++;
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;

    if (ext === '.md') {
      const hMatch = /^(#{1,6})\s+(.+?)\s*#*$/.exec(trimmed);
      if (hMatch) {
        headings.push({ level: hMatch[1].length, text: hMatch[2].trim(), line: lineNo });
      }

      const taskMatch = /^[-*+]\s+\[([ xX])\]\s+(.*)$/.exec(trimmed);
      if (taskMatch) {
        tasks.push({ done: taskMatch[1].toLowerCase() === 'x', text: taskMatch[2].trim(), line: lineNo });
      }

      const blockMatch = /\s\^([a-zA-Z0-9-]+)\s*$/.exec(line);
      if (blockMatch) {
        blocks.push({ id: blockMatch[1], line: lineNo });
      }

      if (/^>\s*\[![a-zA-Z0-9_-]+\]/.test(trimmed)) callouts++;
      if (/^\|.+\|$/.test(trimmed) && i + 1 < lines.length && /^\|[\s:|-]+\|$/.test(lines[i + 1].trim())) tables++;
      if (/^\[\^[^\]]+\]:/.test(trimmed)) footnotes++;
      if (/==[^=\n]+==/.test(line)) highlights++;

      const wikiRe = /(!)?\[\[([^\]\n]+)\]\]/g;
      let wm;
      while ((wm = wikiRe.exec(line)) !== null) {
        const isEmbed = Boolean(wm[1]);
        const inner = wm[2];
        const pipeIdx = inner.indexOf('|');
        const targetPart = (pipeIdx >= 0 ? inner.slice(0, pipeIdx) : inner).trim();
        const alias = pipeIdx >= 0 ? inner.slice(pipeIdx + 1).trim() : null;
        if (!targetPart) continue;
        let targetRaw = targetPart;
        let heading = null;
        let blockId = null;
        const hashIdx = targetPart.indexOf('#');
        if (hashIdx >= 0) {
          targetRaw = targetPart.slice(0, hashIdx).trim();
          const frag = targetPart.slice(hashIdx + 1).trim();
          if (frag.startsWith('^')) blockId = frag.slice(1);
          else if (frag) heading = frag;
        }
        rawLinks.push({
          targetRaw,
          heading,
          blockId,
          alias,
          kind: isEmbed ? 'embed' : 'wikilink',
          line: lineNo,
        });
      }

      const mdRe = /(?<!!)\[([^\]\n]*)\]\(([^)\n]+)\)/g;
      let mm;
      while ((mm = mdRe.exec(line)) !== null) {
        const alias = mm[1].trim() || null;
        const href = mm[2].trim().replace(/^<|>$/g, '');
        if (!href) continue;
        if (/^(https?:|mailto:|tel:)/i.test(href)) {
          rawLinks.push({ targetRaw: href, heading: null, blockId: null, alias, kind: 'markdown', line: lineNo, external: true });
        } else {
          const [pathPart, frag] = href.split('#');
          let decoded = pathPart;
          try { decoded = decodeURIComponent(pathPart); } catch {}
          rawLinks.push({
            targetRaw: decoded,
            heading: frag && !frag.startsWith('^') ? frag : null,
            blockId: frag && frag.startsWith('^') ? frag.slice(1) : null,
            alias,
            kind: 'markdown',
            line: lineNo,
            external: false,
          });
        }
      }

      const tagRe = /(?:^|[\s(])#([a-zA-Z][a-zA-Z0-9_/-]*)/g;
      let tm;
      while ((tm = tagRe.exec(line)) !== null) {
        inlineTags.add(tm[1]);
      }
    }
  }

  const fmTags = Array.isArray(fm.tags)
    ? fm.tags.map(String)
    : (typeof fm.tags === 'string' ? fm.tags.split(/[,\s]+/).filter(Boolean) : []);
  const tags = [...new Set([...fmTags, ...inlineTags])];

  const aliases = Array.isArray(fm.aliases)
    ? fm.aliases.map(String)
    : (typeof fm.aliases === 'string' ? [fm.aliases] : (typeof fm.alias === 'string' ? [fm.alias] : []));

  // One that nobody named is called by its first heading, and which that is the reader of notes says.
  const given = stem.normalize('NFC');
  const title = nameOfNote(fm.title, given, '', '') || (ext === '.md' ? parseMarkdown(raw, { fileName: given, fallbackTitle: given }).title : given);

  const isoFromMtime = todayIso(new Date(mtimeMs || Date.now()));
  const created = (typeof fm.created === 'string' && fm.created) || (typeof fm.date === 'string' && fm.date) || isoFromMtime;
  const updated = (typeof fm.updated === 'string' && fm.updated) || isoFromMtime;
  const words = wordCount(body);

  const normRelPath = relPath.normalize('NFC');
  const normFolder = folder.normalize('NFC');
  const normFileName = fileName.normalize('NFC');

  return {
    id: `note:${normRelPath}`,
    relPath: normRelPath,
    folder: normFolder,
    fileName: normFileName,
    ext,
    title,
    created,
    updated,
    words,
    tags,
    aliases,
    headings,
    blocks,
    tasks,
    features: {
      tables,
      callouts,
      footnotes,
      highlights,
      code: codeBlocks,
      canvas: ext === '.canvas' ? 1 : 0,
    },
    meta: fm,
    rawLinks,
    plainText: body,
  };
}

// ---------- File system helpers ----------

const UNREADABLE = Symbol('UNREADABLE');

async function safeReadDir(dirPath) {
  try {
    return await fsp.readdir(dirPath, { withFileTypes: true });
  } catch (err) {
    if (err && (err.code === 'ENOENT' || err.code === 'ENOTDIR')) return [];
    if (isUnreadableFileError(err)) return [];
    throw err;
  }
}

const FEW_NOTES = 200; // of more, all links are looked at

async function safeStat(filePath, archiveDir = null, relPath = null) {
  try {
    return await fsp.stat(filePath);
  } catch (err) {
    if (err && (err.code === 'ENOENT' || err.code === 'ENOTDIR')) return null;
    if (isUnreadableFileError(err)) {
      if (archiveDir && relPath) noteUnreadableFile(archiveDir, relPath, err);
      return UNREADABLE;
    }
    throw err;
  }
}

async function safeReadText(filePath, archiveDir = null, relPath = null) {
  try {
    const text = await fsp.readFile(filePath, 'utf8');
    if (archiveDir && relPath) clearUnreadableFile(archiveDir, relPath);
    return text;
  } catch (err) {
    if (err && err.code === 'ENOENT') return null;
    if (isUnreadableFileError(err)) {
      if (archiveDir && relPath) noteUnreadableFile(archiveDir, relPath, err);
      return UNREADABLE;
    }
    throw err;
  }
}

async function safeReadJson(filePath, archiveDir = null, relPath = null) {
  const raw = await safeReadText(filePath, archiveDir, relPath);
  if (raw === UNREADABLE) return UNREADABLE;
  if (raw == null) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function parseJsonl(raw) {
  if (raw == null) return [];
  const items = [];
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      items.push(JSON.parse(trimmed));
    } catch {
      // Skip malformed JSONL line so one corrupted line does not break indexing.
    }
  }
  return items;
}

/** Whether this folder is there, but with other capitals: on Windows and macOS `town` finds `Town`. */
async function calledOtherwise(root, dir) {
  const rel = path.relative(root, dir);
  const real = await fsp.realpath(dir).catch(() => dir);
  return !real.endsWith(rel) && real.toLowerCase().endsWith(rel.toLowerCase());
}

async function walkLinkedNoteFiles(notesRoot, limit = Infinity) {
  const results = [];
  const archiveDir = path.resolve(notesRoot, '..', '..');
  const peers = await knownPeerMachines(archiveDir);
  const seenNotes = knownIndexedNotePaths(archiveDir);
  async function walk(absDir, relPrefix) {
    const entries = await safeReadDir(absDir);
    const siblingNames = entries.filter((e) => e.isFile()).map((e) => e.name);
    const siblingLookup = siblingNames.length > 1 ? buildSiblingLookup(siblingNames) : siblingNames;
    for (const ent of entries) {
      if (results.length >= limit) break;
      if (ent.name.startsWith('.')) continue;
      const abs = path.join(absDir, ent.name);
      const rel = relPrefix ? `${relPrefix}/${ent.name}` : ent.name;
      if (
        ent.isFile() &&
        (isSyncTempFile(ent.name) ||
          detectCloudPlaceholder(ent.name) ||
          (await copyOfNoteOnDisk(archiveDir, absDir, ent.name, siblingLookup, { peers, seenNotes, relPrefix })) ||
          (await isWaitingIdenticalCopy(archiveDir, `memory/notes/${rel}`, { siblingNames })))
      ) {
        continue;
      }
      if (ent.isDirectory()) {
        await walk(abs, rel);
      } else if (ent.isFile()) {
        const ext = path.extname(ent.name).toLowerCase();
        if (LINKED_NOTE_EXTS.has(ext)) {
          results.push({ rel, abs, ext });
        }
      }
    }
  }
  await walk(notesRoot, '');
  results.sort((a, b) => naturalSort(a.rel, b.rel));
  return results;
}

async function mapConcurrent(items, limit, fn) {
  if (!items.length) return [];
  const results = new Array(items.length);
  let nextIdx = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (nextIdx < items.length) {
      const idx = nextIdx++;
      results[idx] = await fn(items[idx], idx);
    }
  });
  await Promise.all(workers);
  return results;
}

function isSameStat(stat, row) {
  return Boolean(row && stat && row.mtime_ms === stat.mtimeMs && row.size === stat.size);
}

/** The last part of a path or of what a link says, as links are compared. */
const lastName = (text) => toPosixRel(String(text || '').trim()).toLowerCase().split('/').pop();

function toPosixRel(relPath) {
  return String(relPath || '').replace(/\\/g, '/').replace(/^\/+/, '');
}

const SOURCES = 'scholar/sources/';
// What the index itself does not hold, and a window that shows it wants to be told of: the kind of news, by its place.
const TOLD_OF = [
  ['rules', /^privacy\/exclusions\.json$/],
  ['sent', /^privacy\/outbound\.jsonl$/],
  ['discovery', /^discoveries\/(d-[^/]+)\.json$/],
  ['errand', /^errands\/(e-[^/]+)\.json$/],
  ['composition', /^compositions\/([^/]+)\.json$/],
  ['morning', /^mornings\/([^/]+)\.json$/],
  ['template', /^templates\/.+\.md$/],
  ['research', /^scholar\/(?:.+\.(?:json|md|csl)|projects\/[^/.]+)$/],
  ['people', /^manuscripts\/([^/]+)\/people\.json$/],
  ['asked', /^manuscripts\/([^/]+)\/asked\/a-\d+\.json$/],
  ['letters', /^manuscripts\/([^/]+)\/(?:letters\/l-[^/]+|poetics)\.json$/],
];
// The same of what lies among your notes and is none: the news says where it lies there.
/** What a note can show besides other notes: the page that shows it, or has a place for it, is told when it comes and changes. */
const SHOWN_RE = /^memory\/notes\/.+\.(?:canvas|excalidraw|csv|tsv|base|pdf|png|jpe?g|gif|webp|avif|svg|bmp|mp3|wav|ogg|oga|opus|m4a|aac|flac|3gp|mp4|webm|ogv|mov|mkv|py|json|jsonc|js|mjs|cjs|ts|tsx|jsx|css|scss|less|html|htm|xml|yaml|yml|toml|ini|cfg|conf|sh|bash|zsh|ps1|sql|r|rb|go|rs|c|h|cc|cpp|hpp|java|kt|swift|lua|tex|bib|log|diff|patch)$/i;
/** Whether no table holds it, and it is told of all the same. */
const isUntabled = (rel) => Boolean(toldOf(rel)) || SHOWN_RE.test(rel);
/** `{ kind, id }` of such a file, or null. */
function toldOf(rel) {
  for (const [kind, place] of TOLD_OF) {
    const its = place.exec(rel);
    if (its) return { kind, id: its[1] || '' };
  }
  return null;
}

/** Whether a sync program may have given this name to a second version of a file, or to one that has not come yet. */
const maybeSecond = (rel) => {
  if (surelySecond(rel)) return true;
  const base = path.posix.basename(rel);
  return / - Copy(?: \(\d+\))?\.| \(\d{1,2}\)\.| [2-9]\d?\.|-(?:DESKTOP|LAPTOP|WIN|MACBOOK|IMAC|MAC|PC)[-.\d]/i.test(base)
    || /-(?=[A-Z0-9_-]*[A-Z][A-Z0-9_-]*[A-Z])[A-Z][A-Z0-9_-]{2,24}\./.test(base);
};
/** The names among them that no person gives. */
const surelySecond = (rel) => /^privacy\/exclusions.+\.json$/i.test(rel) ||
  /sync-conflict-|conflicted copy|\.conflict-|\.(?:icloud|onedrive)$|\.orig$|_(?:LOCAL|REMOTE|BASE|BACKUP)_/i.test(path.posix.basename(rel));

function isIgnoredWatchPath(relPosix) {
  if (!relPosix) return true;
  if (relPosix === 'reading' || relPosix.startsWith('reading/')) return true;
  if (relPosix === INDEX_DIR_NAME || relPosix.startsWith(`${INDEX_DIR_NAME}/`)) return true;
  if (relPosix === 'inbox' || relPosix.startsWith('inbox/')) return true;
  if (relPosix === 'trash' || relPosix.startsWith('trash/')) return true;
  if (relPosix === 'history' || relPosix.startsWith('history/')) return true;
  if (relPosix === 'arrangements' || relPosix.startsWith('arrangements/')) return true;
  const base = path.posix.basename(relPosix);
  if (base.startsWith('.') || isSyncTempFile(base)) return true;
  return false;
}

export function isCorruptDbError(err) {
  if (!err) return false;
  if (err.isCacheCorrupt) return true;
  if (err.errcode === 11 || err.errcode === 26) return true; // SQLITE_CORRUPT, SQLITE_NOTADB
  const msg = String(err.message || err).toLowerCase();
  const code = String(err.errstr || err.code || '').toLowerCase();
  return (
    msg.includes('not a database') ||
    msg.includes('malformed') ||
    msg.includes('corrupt') ||
    msg.includes('file is encrypted') ||
    code.includes('corrupt') ||
    code.includes('notadb')
  );
}

function isReadOnlyFsError(err) {
  const code = String(err?.code || '').toUpperCase();
  const msg = String(err?.message || '').toLowerCase();
  return (
    code === 'EACCES' ||
    code === 'EPERM' ||
    code === 'EROFS' ||
    msg.includes('readonly') ||
    msg.includes('read-only') ||
    msg.includes('unable to open database file')
  );
}

function isLockedOrBusyError(err) {
  if (!err) return false;
  if (err.errcode === 5 || err.errcode === 6 || err.errcode === 10) return true; // SQLITE_BUSY, SQLITE_LOCKED, SQLITE_IOERR
  const code = String(err.code || '').toUpperCase();
  const msg = String(err.message || err).toLowerCase();
  return (
    code === 'EBUSY' ||
    code === 'EPERM' ||
    code === 'EACCES' ||
    msg.includes('database is locked') ||
    msg.includes('database table is locked') ||
    msg.includes('busy') ||
    msg.includes('disk i/o error')
  );
}

// ---------- SQLite Schema (physical-location keys prevent duplicate-ID clobbering) ----------

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS files (
  rel_path TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  entity_id TEXT,
  mtime_ms REAL NOT NULL,
  size INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_files_kind ON files(kind);
CREATE INDEX IF NOT EXISTS idx_files_entity ON files(entity_id);

CREATE TABLE IF NOT EXISTS works (
  dir_name TEXT PRIMARY KEY,
  id TEXT NOT NULL,
  title TEXT NOT NULL,
  short TEXT NOT NULL,
  author TEXT NOT NULL,
  author_sort TEXT NOT NULL,
  year INTEGER,
  year_label TEXT NOT NULL,
  acquired TEXT NOT NULL,
  status TEXT NOT NULL,
  total_words INTEGER NOT NULL DEFAULT 0,
  meta_json TEXT NOT NULL,
  raw_meta_json TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_works_id ON works(id);

CREATE TABLE IF NOT EXISTS texts (
  dir_name TEXT NOT NULL,
  file_name TEXT NOT NULL,
  id TEXT NOT NULL,
  work_id TEXT NOT NULL,
  seq INTEGER NOT NULL,
  n INTEGER NOT NULL,
  title TEXT NOT NULL,
  label TEXT NOT NULL,
  short TEXT NOT NULL,
  form TEXT NOT NULL,
  author TEXT NOT NULL,
  translator TEXT,
  source_json TEXT NOT NULL,
  words INTEGER NOT NULL,
  chars INTEGER NOT NULL DEFAULT 0,
  block_count INTEGER NOT NULL,
  paragraphs INTEGER NOT NULL,
  speeches INTEGER NOT NULL,
  stanzas INTEGER NOT NULL,
  lines INTEGER NOT NULL,
  extra_json TEXT NOT NULL DEFAULT '{}',
  PRIMARY KEY (dir_name, file_name)
);
CREATE INDEX IF NOT EXISTS idx_texts_id ON texts(id);
CREATE INDEX IF NOT EXISTS idx_texts_work ON texts(work_id, seq);
CREATE INDEX IF NOT EXISTS idx_texts_dir ON texts(dir_name, seq);

CREATE TABLE IF NOT EXISTS target_refs (
  dir_name TEXT NOT NULL,
  file_name TEXT NOT NULL,
  target_id TEXT NOT NULL,
  work_id TEXT NOT NULL,
  text_id TEXT,
  target_type TEXT NOT NULL,
  PRIMARY KEY (dir_name, file_name, target_id)
);

CREATE TABLE IF NOT EXISTS book_headings (
  dir_name TEXT PRIMARY KEY,
  work_id TEXT NOT NULL,
  headings_json TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_book_headings_work ON book_headings(work_id);
CREATE INDEX IF NOT EXISTS idx_target_refs_target ON target_refs(target_id);
CREATE INDEX IF NOT EXISTS idx_target_refs_dir ON target_refs(dir_name);

CREATE TABLE IF NOT EXISTS annotations (
  file_name TEXT NOT NULL,
  seq INTEGER NOT NULL,
  id TEXT NOT NULL,
  has_explicit_id INTEGER NOT NULL DEFAULT 1,
  file_work_id TEXT NOT NULL,
  work_id TEXT NOT NULL,
  text_id TEXT,
  target TEXT NOT NULL,
  target_type TEXT NOT NULL,
  date TEXT NOT NULL,
  kind TEXT NOT NULL,
  quote TEXT NOT NULL,
  note TEXT NOT NULL,
  raw_json TEXT NOT NULL,
  data_json TEXT NOT NULL,
  PRIMARY KEY (file_name, seq)
);
CREATE INDEX IF NOT EXISTS idx_annotations_id ON annotations(id);
CREATE INDEX IF NOT EXISTS idx_annotations_work ON annotations(work_id);
CREATE INDEX IF NOT EXISTS idx_annotations_text ON annotations(text_id);

CREATE TABLE IF NOT EXISTS manuscripts (
  dir_name TEXT PRIMARY KEY,
  id TEXT NOT NULL,
  title TEXT NOT NULL,
  kind TEXT NOT NULL,
  started TEXT NOT NULL,
  words INTEGER NOT NULL DEFAULT 0,
  data_json TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_manuscripts_id ON manuscripts(id);

CREATE TABLE IF NOT EXISTS manuscript_chapters (
  dir_name TEXT NOT NULL,
  seq INTEGER NOT NULL,
  id TEXT NOT NULL,
  manuscript_id TEXT NOT NULL,
  n INTEGER NOT NULL,
  file_name TEXT,
  title TEXT NOT NULL,
  words INTEGER NOT NULL,
  last_edited TEXT NOT NULL,
  data_json TEXT NOT NULL,
  raw_text TEXT NOT NULL,
  PRIMARY KEY (dir_name, seq)
);
CREATE INDEX IF NOT EXISTS idx_ms_chapters_ms ON manuscript_chapters(manuscript_id, n);

CREATE TABLE IF NOT EXISTS memories (
  rel_path TEXT PRIMARY KEY,
  id TEXT NOT NULL,
  raw_id TEXT NOT NULL DEFAULT '',
  slug TEXT NOT NULL DEFAULT '',
  file_name TEXT NOT NULL,
  date TEXT NOT NULL,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  voice TEXT NOT NULL,
  words INTEGER NOT NULL,
  data_json TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_memories_date ON memories(date, id);

CREATE TABLE IF NOT EXISTS agent_memory (
  agent_id TEXT NOT NULL,
  file_name TEXT NOT NULL,
  seq INTEGER NOT NULL,
  id TEXT NOT NULL,
  bucket TEXT NOT NULL,
  date TEXT NOT NULL,
  title TEXT NOT NULL,
  data_json TEXT NOT NULL,
  PRIMARY KEY (agent_id, file_name, seq)
);
CREATE INDEX IF NOT EXISTS idx_agent_memory_agent ON agent_memory(agent_id, bucket, seq);

CREATE TABLE IF NOT EXISTS summons (
  file_name TEXT PRIMARY KEY,
  id TEXT NOT NULL,
  date TEXT NOT NULL,
  agent TEXT NOT NULL,
  surface TEXT NOT NULL,
  anchor_ref TEXT,
  anchor_quote TEXT NOT NULL,
  prompt TEXT NOT NULL,
  data_json TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_summons_date ON summons(date, id);

CREATE TABLE IF NOT EXISTS state_cache (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  data_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS search_docs (
  doc_id INTEGER PRIMARY KEY AUTOINCREMENT,
  ref_key TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  work_id TEXT,
  text_id TEXT,
  block_id TEXT,
  author TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL DEFAULT '',
  subtitle TEXT NOT NULL DEFAULT '',
  date TEXT NOT NULL DEFAULT '',
  content TEXT NOT NULL DEFAULT '',
  has_cjk INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_search_docs_kind ON search_docs(kind);
CREATE INDEX IF NOT EXISTS idx_search_docs_work ON search_docs(work_id);
CREATE INDEX IF NOT EXISTS idx_search_docs_text ON search_docs(text_id);
CREATE INDEX IF NOT EXISTS idx_search_docs_meta ON search_docs(doc_id, kind, work_id, author);
CREATE INDEX IF NOT EXISTS idx_search_docs_cjk ON search_docs(has_cjk) WHERE has_cjk = 1;

CREATE VIRTUAL TABLE IF NOT EXISTS search_fts USING fts5(
  title,
  author,
  content,
  content='',
  contentless_delete=1,
  tokenize="unicode61 remove_diacritics 2 categories 'L* N* Co Mn Mc'"
);

CREATE TRIGGER IF NOT EXISTS search_docs_ad AFTER DELETE ON search_docs BEGIN
  DELETE FROM search_fts WHERE rowid = old.doc_id;
END;

CREATE TABLE IF NOT EXISTS graph_cache (
  cache_key TEXT PRIMARY KEY,
  revision INTEGER NOT NULL,
  value_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS graph_terms (
  text_id TEXT PRIMARY KEY,
  work_id TEXT NOT NULL,
  dir_name TEXT NOT NULL,
  file_name TEXT NOT NULL,
  mtime_ms REAL NOT NULL,
  size INTEGER NOT NULL,
  terms_json TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_graph_terms_work ON graph_terms(work_id);

CREATE TABLE IF NOT EXISTS linked_notes (
  id TEXT PRIMARY KEY,
  rel_path TEXT NOT NULL UNIQUE,
  folder TEXT NOT NULL,
  file_name TEXT NOT NULL,
  ext TEXT NOT NULL,
  title TEXT NOT NULL,
  created TEXT NOT NULL DEFAULT '',
  updated TEXT NOT NULL DEFAULT '',
  mtime_ms REAL NOT NULL,
  size INTEGER NOT NULL,
  words INTEGER NOT NULL DEFAULT 0,
  tags_json TEXT NOT NULL DEFAULT '[]',
  aliases_json TEXT NOT NULL DEFAULT '[]',
  headings_json TEXT NOT NULL DEFAULT '[]',
  blocks_json TEXT NOT NULL DEFAULT '[]',
  tasks_json TEXT NOT NULL DEFAULT '[]',
  features_json TEXT NOT NULL DEFAULT '{}',
  meta_json TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS idx_linked_notes_folder ON linked_notes(folder);
CREATE INDEX IF NOT EXISTS idx_linked_notes_updated ON linked_notes(updated);

CREATE TABLE IF NOT EXISTS note_links (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  src_id TEXT NOT NULL,
  target_raw TEXT NOT NULL,
  target_id TEXT,
  heading TEXT,
  block_id TEXT,
  alias TEXT,
  kind TEXT NOT NULL DEFAULT 'wikilink',
  line INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'unresolved'
);
CREATE INDEX IF NOT EXISTS idx_note_links_src ON note_links(src_id);
CREATE INDEX IF NOT EXISTS idx_note_links_target ON note_links(target_id);
`;

// ---------- ArchiveIndex ----------

/** The person's entries with the ids the page knows them by: [{ rel_path, m }]. Two files may ask for the same id. */
export function memoryEntries(db) {
  const rows = db.prepare('SELECT rel_path, raw_id, slug, date, data_json FROM memories').all();
  const byRel = new Map(rows.map((r) => [r.rel_path, { r, m: parseCachedJson(r.data_json) }]));
  const ids = giveIds([...byRel].map(([rel, { r, m }]) => ({ rel, raw: r.raw_id || m.id, long: `h-${r.date}-${r.slug || 'entry'}` })));
  return [...ids].map(([id, { rel }]) => {
    const { m } = byRel.get(rel);
    m.id = id;
    return { rel_path: rel, m };
  });
}

// Keep the label-only upgrade for a library with no notes or questions to index again.
// Either version could strip a credit separated by a dash (even in a
// filename), and 11 also recognises parentheses. Let normal reconciliation
// refresh the affected books, including chapters and search, after a restart
// too. A negative size can never match a file. Keep the other file stamps.
function refreshBookLabels(db) {
  db.exec('BEGIN IMMEDIATE');
  try {
    if (db.prepare('SELECT 1 FROM annotations UNION ALL SELECT 1 FROM summons LIMIT 1').get()) {
      db.exec('ROLLBACK');
      return false;
    }
    if (db.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get()?.value === '10') {
      db.exec(`CREATE TABLE IF NOT EXISTS book_headings (
        dir_name TEXT PRIMARY KEY,
        work_id TEXT NOT NULL,
        headings_json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_book_headings_work ON book_headings(work_id);`);
      const refresh = db.prepare("UPDATE files SET size = -1 WHERE entity_id = ? AND kind IN ('book_meta', 'book_text')");
      for (const { id, raw_meta_json } of db.prepare('SELECT id, raw_meta_json FROM works').iterate()) {
        const meta = JSON.parse(raw_meta_json);
        const credit = /[\s_][-–—][\s_]|\(/u;
        if (credit.test(meta.title) || credit.test(meta.sourceFilename)) refresh.run(id);
      }
      db.exec("DELETE FROM graph_cache; UPDATE meta SET value = value + 1 WHERE key = 'revision'; UPDATE meta SET value = '16' WHERE key = 'schema_version'");
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    if (isLockedOrBusyError(err) || isReadOnlyFsError(err)) throw err;
    return false; // incomplete cache, use the usual rebuild
  }
  return db.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get()?.value === '16';
}

export class ArchiveIndex extends EventEmitter {
  constructor(archiveDir) {
    super();
    this.archiveDir = path.resolve(archiveDir);
    this.indexDir = path.join(this.archiveDir, INDEX_DIR_NAME);
    this.dbPath = path.join(this.indexDir, INDEX_FILE_NAME);
    this.db = null;
    this.inMemory = false;
    this.closed = false;
    this.watching = false;
    this._watchers = [];
    this._watchDirtyPaths = new Set();
    this._told = new Map(); // path -> what it was when it was told of last, for what is in no table
    this._watchNeedsFullScan = false;
    this._watchTimer = null;
    this._watchRestartTimer = null;
    this._syncQueue = Promise.resolve();
    this._hasSyncedOnce = false;
    this._warmReconciling = false;
    this._coldIndexing = { active: false, indexedWorks: 0, totalWorks: 0 };
    this._coldIndexPromise = null;
    this._coldWorker = null;
    this._coldBookDirs = null;
    this._diskTextFileMap = new Map();
    this._pendingMutationScopes = new Map(); // scope -> count
    this._saidScopes = new Map(); // scope -> how many of those say themselves which files they changed
    this._pendingFullMutations = 0;
    this._recentMutations = []; // [{ scopes, until }]
    this._flushingAll = null; // everything is looked through before some requests
    this._bringing = false; // files that a request brings are being taken in
    this._gone = new Map(); // files the scan at work does not find any more -> as they were
    this._foundBy = new Set(); // who wrote the files it found changed
    this._noteLinkCache = null;
    this._stmts = null;
  }

  _removeDbFiles(targetPath = this.dbPath) {
    for (const suffix of ['', '-wal', '-shm']) {
      try { fs.rmSync(targetPath + suffix, { force: true }); } catch {}
    }
    return !fs.existsSync(targetPath);
  }

  // A broken index is set aside, not deleted; the archive check removes the copy once the new index is whole.
  _setDbAside(targetPath = this.dbPath) {
    for (const suffix of ['', '-wal', '-shm']) {
      try { fs.renameSync(targetPath + suffix, `${targetPath}${suffix}.aside`); } catch {}
    }
    return !fs.existsSync(targetPath);
  }

  _cleanupStaleIndexFiles(activePath) {
    try {
      const activeBase = path.basename(activePath || '');
      const entries = fs.readdirSync(this.indexDir);
      for (const name of entries) {
        const m = /^(index-v\d+(?:-[^.]+)?\.db)(?:-wal|-shm)?$/.exec(name);
        if (!m) continue;
        if (m[1] === activeBase) continue;
        try { fs.rmSync(path.join(this.indexDir, name), { force: true }); } catch {}
      }
    } catch {}
  }

  _uniqueSiblingDbPath() {
    const tag = `${process.pid}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    return path.join(this.indexDir, `index-v${SCHEMA_VERSION}-${tag}.db`);
  }

  _recoverFromCorruption() {
    this._noteLinkCache = null;
    if (this.db) {
      try { this.db.close(); } catch {}
      this.db = null;
      this._stmts = null;
    }
    this._hasSyncedOnce = false;
    const aside = this._setDbAside(this.dbPath);
    if (!aside && !this.inMemory) {
      this.dbPath = this._uniqueSiblingDbPath();
    }
    this.open();
  }

  open() {
    if (this.db && !this.closed) return this;
    this.closed = false;
    if (!this.inMemory && this.archiveDir) {
      noteArchiveOpeningSync(this.archiveDir);
    }

    const initDb = (dbPath) => {
      const db = new DatabaseSync(dbPath);
      try {
        if (dbPath !== ':memory:') {
          db.exec('PRAGMA busy_timeout = 3000;');
          db.exec('PRAGMA journal_mode = WAL;');
          db.exec('PRAGMA synchronous = NORMAL;');
          db.exec('PRAGMA busy_timeout = 15000;');
        }
        db.exec('PRAGMA temp_store = MEMORY;');
        db.exec('PRAGMA foreign_keys = ON;');
        db.exec('PRAGMA cache_size = -16000;');

        const hasMeta = db
          .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='meta'")
          .get();
        if (hasMeta) {
          const row = db.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get();
          const currentVer = row ? Number(row.value) : 0;
          if (currentVer !== SCHEMA_VERSION && !(currentVer === 10 && SCHEMA_VERSION === 16 && refreshBookLabels(db))) {
            db.close();
            return { rebuild: true };
          }
          const hasFiles = db
            .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='files'")
            .get();
          if (!hasFiles) {
            db.close();
            return { rebuild: true };
          }
          db.prepare('SELECT 1 FROM files LIMIT 1').get();
        }

        if (!hasMeta && dbPath !== ':memory:') {
          db.exec('PRAGMA auto_vacuum = INCREMENTAL;');
        }
        db.exec(SCHEMA_SQL);
        db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('schema_version', ?)").run(
          String(SCHEMA_VERSION)
        );
        db.prepare("INSERT OR IGNORE INTO meta (key, value) VALUES ('revision', '0')").run();
        if (!hasMeta) {
          db.prepare("INSERT OR IGNORE INTO meta (key, value) VALUES ('graph_cache_version', ?)").run(
            String(GRAPH_CACHE_VERSION)
          );
        }
        if (db.prepare(`SELECT 1 FROM summons WHERE data_json NOT LIKE '%"answeredAt":%' LIMIT 1`).get()) {
          db.exec("UPDATE files SET size = -1 WHERE kind = 'summons'");
        }
        return { db };
      } catch (err) {
        try { db.close(); } catch {}
        throw err;
      }
    };

    const defaultPath = path.join(this.indexDir, INDEX_FILE_NAME);
    const versionedPath = path.join(this.indexDir, `index-v${SCHEMA_VERSION}.db`);

    const tryOpenCandidate = (candidatePath) => {
      try {
        let res = initDb(candidatePath);
        if (res.db) return { db: res.db, path: candidatePath };
        if (res.rebuild) {
          const removed = this._removeDbFiles(candidatePath);
          if (!removed) return null;
          // If an earlier run built a clean versioned sibling while index.db was locked,
          // promote it into index.db now that the old file is gone.
          if (
            candidatePath === defaultPath &&
            fs.existsSync(versionedPath) &&
            !fs.existsSync(versionedPath + '-wal') &&
            !fs.existsSync(versionedPath + '-shm')
          ) {
            try { fs.renameSync(versionedPath, defaultPath); } catch {}
          }
          res = initDb(candidatePath);
          if (res.db) return { db: res.db, path: candidatePath };
          return null;
        }
        return null;
      } catch (err) {
        if (isCorruptDbError(err)) {
          if (this._setDbAside(candidatePath)) {
            try {
              const res = initDb(candidatePath);
              if (res.db) return { db: res.db, path: candidatePath };
            } catch {}
          }
          return null;
        }
        if (isLockedOrBusyError(err)) {
          // Do not delete a healthy database file that is only transiently busy; fall back to a sibling.
          return null;
        }
        if (isReadOnlyFsError(err)) return { readOnly: true };
        throw err;
      }
    };

    let opened = null;
    try {
      fs.mkdirSync(this.indexDir, { recursive: true });
      const candidates = [this.dbPath];
      if (!candidates.includes(versionedPath)) candidates.push(versionedPath);
      candidates.push(this._uniqueSiblingDbPath());

      for (const candidatePath of candidates) {
        const res = tryOpenCandidate(candidatePath);
        if (res && res.readOnly) {
          opened = null;
          break;
        }
        if (res && res.db) {
          opened = { db: res.db, path: res.path, inMemory: false };
          break;
        }
      }
    } catch (err) {
      if (!isReadOnlyFsError(err) && !isCorruptDbError(err) && !isLockedOrBusyError(err)) {
        throw err;
      }
    }

    if (!opened) {
      const mem = initDb(':memory:');
      opened = { db: mem.db, path: ':memory:', inMemory: true };
    }

    this.db = opened.db;
    this.inMemory = opened.inMemory;
    if (!opened.inMemory) {
      this.dbPath = opened.path;
      this._cleanupStaleIndexFiles(this.dbPath);
    }

    this._prepareStatements();
    return this;
  }

  _prepareStatements() {
    const db = this.db;
    this._stmts = {
      getMeta: db.prepare('SELECT value FROM meta WHERE key = ?'),
      setMeta: db.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)'),
      allFiles: db.prepare('SELECT rel_path, kind, entity_id, mtime_ms, size FROM files'),
      fileByPath: db.prepare('SELECT rel_path, kind, entity_id, mtime_ms, size FROM files WHERE rel_path = ?'),
      filesUnder: db.prepare(
        'SELECT rel_path, kind, entity_id, mtime_ms, size FROM files WHERE rel_path >= ? AND rel_path < ?'
      ),
      foldersOfBooks: db.prepare("SELECT DISTINCT substr(rel_path, 7, instr(substr(rel_path, 7), '/') - 1) AS dir FROM files WHERE rel_path >= 'books/' AND rel_path < 'books0' AND instr(substr(rel_path, 7), '/') > 1"),
      upsertFile: db.prepare(
        'INSERT OR REPLACE INTO files (rel_path, kind, entity_id, mtime_ms, size) VALUES (?, ?, ?, ?, ?)'
      ),
      deleteFile: db.prepare('DELETE FROM files WHERE rel_path = ?'),
      deleteFilesByPrefix: db.prepare('DELETE FROM files WHERE substr(rel_path, 1, length(?)) = ?'),

      getSearchDocId: db.prepare('SELECT doc_id FROM search_docs WHERE ref_key = ?'),
      insertSearchDoc: db.prepare(`
        INSERT INTO search_docs (ref_key, kind, entity_id, work_id, text_id, block_id, author, title, subtitle, date, content, has_cjk)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `),
      updateSearchDoc: db.prepare(`
        UPDATE search_docs SET
          kind = ?, entity_id = ?, work_id = ?, text_id = ?, block_id = ?,
          author = ?, title = ?, subtitle = ?, date = ?, content = ?, has_cjk = ?
        WHERE doc_id = ?
      `),
      insertSearchFts: db.prepare('INSERT INTO search_fts(rowid, title, author, content) VALUES (?, ?, ?, ?)'),
      deleteSearchFtsByRowid: db.prepare('DELETE FROM search_fts WHERE rowid = ?'),
      upsertSearch: {
        run: (...args) => this._upsertSearchDoc(...args),
      },
      deleteSearchByKey: db.prepare('DELETE FROM search_docs WHERE ref_key = ?'),
      deleteSearchByPrefix: db.prepare('DELETE FROM search_docs WHERE substr(ref_key, 1, length(?)) = ?'),

      getWorkByDir: db.prepare('SELECT * FROM works WHERE dir_name = ?'),
      getWorkById: db.prepare('SELECT * FROM works WHERE id = ? ORDER BY dir_name ASC LIMIT 1'),
      upsertWork: db.prepare(`
        INSERT OR REPLACE INTO works
          (dir_name, id, title, short, author, author_sort, year, year_label, acquired, status, total_words, meta_json, raw_meta_json)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `),
      deleteWorkByDir: db.prepare('DELETE FROM works WHERE dir_name = ?'),

      upsertText: db.prepare(`
        INSERT OR REPLACE INTO texts
          (dir_name, file_name, id, work_id, seq, n, title, label, short, form, author, translator, source_json, words, chars, block_count, paragraphs, speeches, stanzas, lines, extra_json)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `),
      getTextByDirFile: db.prepare('SELECT id, work_id FROM texts WHERE dir_name = ? AND file_name = ?'),
      getTextWorkById: db.prepare('SELECT work_id FROM texts WHERE id = ? ORDER BY dir_name ASC, seq ASC LIMIT 1'),
      deleteTextByDirFile: db.prepare('DELETE FROM texts WHERE dir_name = ? AND file_name = ?'),
      deleteTextsByDir: db.prepare('DELETE FROM texts WHERE dir_name = ?'),
      upsertGraphTerms: db.prepare(`
        INSERT OR REPLACE INTO graph_terms (text_id, work_id, dir_name, file_name, mtime_ms, size, terms_json)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `),
      deleteGraphTermsByDirFile: db.prepare('DELETE FROM graph_terms WHERE dir_name = ? AND file_name = ?'),
      deleteGraphTermsByDir: db.prepare('DELETE FROM graph_terms WHERE dir_name = ?'),
      sumWorkWordsByDir: db.prepare('SELECT COALESCE(SUM(words), 0) AS total FROM texts WHERE dir_name = ?'),
      listTextsForDir: db.prepare('SELECT dir_name, file_name, id, seq FROM texts WHERE dir_name = ?'),
      listTextMetaForDir: db.prepare('SELECT id, file_name, title, short, label, seq FROM texts WHERE dir_name = ? ORDER BY seq ASC, file_name ASC'),
      updateTextSeq: db.prepare('UPDATE texts SET seq = ? WHERE dir_name = ? AND file_name = ?'),
      upsertBookHeadings: db.prepare('INSERT OR REPLACE INTO book_headings (dir_name, work_id, headings_json) VALUES (?, ?, ?)'),
      deleteBookHeadingsByDir: db.prepare('DELETE FROM book_headings WHERE dir_name = ?'),
      getBookHeadingsByWork: db.prepare('SELECT headings_json FROM book_headings WHERE work_id = ? ORDER BY dir_name ASC LIMIT 1'),
      allBookHeadings: db.prepare('SELECT dir_name, work_id, headings_json FROM book_headings'),

      deleteTargetRefsByDir: db.prepare('DELETE FROM target_refs WHERE dir_name = ?'),
      deleteTargetRefsByDirFile: db.prepare('DELETE FROM target_refs WHERE dir_name = ? AND file_name = ?'),
      upsertTargetRef: db.prepare(
        'INSERT OR REPLACE INTO target_refs (dir_name, file_name, target_id, work_id, text_id, target_type) VALUES (?, ?, ?, ?, ?, ?)'
      ),
      findTargetRef: db.prepare(
        'SELECT work_id, text_id, target_type FROM target_refs WHERE target_id = ? ORDER BY dir_name ASC, file_name ASC LIMIT 1'
      ),

      countAnnotations: db.prepare('SELECT COUNT(*) AS c FROM annotations'),
      allAnnotationsRaw: db.prepare(`
        SELECT a.file_name, a.seq, a.file_work_id, a.raw_json, a.data_json, s.author AS said_author, s.title AS said_title
        FROM annotations a LEFT JOIN search_docs s ON s.ref_key = 'note-row:' || a.file_name || ':' || a.seq
      `),
      deleteAnnotationsByFile: db.prepare('DELETE FROM annotations WHERE file_name = ?'),
      selectAnnotationsByFile: db.prepare('SELECT seq, id FROM annotations WHERE file_name = ?'),
      upsertAnnotation: db.prepare(`
        INSERT OR REPLACE INTO annotations
          (file_name, seq, id, has_explicit_id, file_work_id, work_id, text_id, target, target_type, date, kind, quote, note, raw_json, data_json)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `),

      getManuscriptByDir: db.prepare('SELECT id, title FROM manuscripts WHERE dir_name = ?'),
      countMsChapters: db.prepare('SELECT count(*) AS n FROM manuscript_chapters WHERE dir_name = ?'),
      wordsForText: db.prepare('SELECT words FROM manuscript_chapters WHERE dir_name = ? AND seq = ? AND raw_text = ?'),
      sameMsChapter: db.prepare('SELECT 1 FROM manuscript_chapters WHERE dir_name = ? AND seq = ? AND data_json = ?'),
      deleteManuscriptByDir: db.prepare('DELETE FROM manuscripts WHERE dir_name = ?'),
      deleteMsChaptersByDir: db.prepare('DELETE FROM manuscript_chapters WHERE dir_name = ?'),
      upsertManuscript: db.prepare(`
        INSERT OR REPLACE INTO manuscripts (dir_name, id, title, kind, started, words, data_json)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `),
      upsertMsChapter: db.prepare(`
        INSERT OR REPLACE INTO manuscript_chapters
          (dir_name, seq, id, manuscript_id, n, file_name, title, words, last_edited, data_json, raw_text)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `),

      getMemoryByRel: db.prepare('SELECT id FROM memories WHERE rel_path = ?'),
      allMemoryIds: db.prepare('SELECT id, rel_path FROM memories'),
      deleteMemoryByRel: db.prepare('DELETE FROM memories WHERE rel_path = ?'),
      upsertMemory: db.prepare(`
        INSERT OR REPLACE INTO memories (rel_path, id, raw_id, slug, file_name, date, kind, title, voice, words, data_json)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `),

      deleteAgentMemoryByAgent: db.prepare('DELETE FROM agent_memory WHERE agent_id = ?'),
      upsertAgentMemory: db.prepare(`
        INSERT OR REPLACE INTO agent_memory (agent_id, file_name, seq, id, bucket, date, title, data_json)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `),

      getSummonByFile: db.prepare('SELECT id FROM summons WHERE file_name = ?'),
      deleteSummonByFile: db.prepare('DELETE FROM summons WHERE file_name = ?'),
      upsertSummon: db.prepare(`
        INSERT OR REPLACE INTO summons (file_name, id, date, agent, surface, anchor_ref, anchor_quote, prompt, data_json)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `),

      upsertState: db.prepare('INSERT OR REPLACE INTO state_cache (id, data_json) VALUES (1, ?)'),
      getState: db.prepare('SELECT data_json FROM state_cache WHERE id = 1'),

      getLinkedNoteByRel: db.prepare('SELECT id, rel_path, file_name, ext, title, aliases_json FROM linked_notes WHERE rel_path = ?'),
      allLinkedNoteTargets: db.prepare('SELECT id, rel_path, file_name, ext, title, aliases_json FROM linked_notes'),
      deleteLinkedNoteByRel: db.prepare('DELETE FROM linked_notes WHERE rel_path = ?'),
      upsertLinkedNote: db.prepare(`
        INSERT OR REPLACE INTO linked_notes
          (id, rel_path, folder, file_name, ext, title, created, updated, mtime_ms, size, words, tags_json, aliases_json, headings_json, blocks_json, tasks_json, features_json, meta_json)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `),
      deleteNoteLinksBySrc: db.prepare('DELETE FROM note_links WHERE src_id = ?'),
      noteLinksBySrc: db.prepare("SELECT kind, target_raw, target_id, status FROM note_links WHERE src_id = ? AND status != 'external'"),
      insertNoteLink: db.prepare(`
        INSERT INTO note_links (src_id, target_raw, target_id, heading, block_id, alias, kind, line, status)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `),
      // As two lists in one row: tens of thousands of rows of their own take several times as long to read.
      noteLinkTargets: db.prepare("SELECT json_group_array(id) AS ids, json_group_array(target_raw) AS targets FROM note_links WHERE status != 'external'"),
      noteLinkIdsBySrc: db.prepare("SELECT id FROM note_links WHERE src_id = ? AND status != 'external'"),
      noteLinkById: db.prepare('SELECT id, src_id, target_raw, kind, target_id, status FROM note_links WHERE id = ?'),
      allNonExternalNoteLinks: db.prepare("SELECT id, src_id, target_raw, kind, target_id, status FROM note_links WHERE status != 'external'"),
      updateNoteLinkResolution: db.prepare('UPDATE note_links SET target_id = ?, status = ? WHERE id = ?'),
      dataVersion: db.prepare('PRAGMA data_version'),
    };

    // Files are written down through these alone, so that a scan knows which it found changed.
    const { upsertFile, deleteFile, deleteFilesByPrefix } = this._stmts;
    this._stmts.upsertFile = {
      run: (rel, kind, id, mtime, size) => { this._found(rel, stateOf(mtime, size)); return upsertFile.run(rel, kind, id, mtime, size); },
    };
    this._stmts.deleteFile = { run: (rel) => { this._found(rel, null); return deleteFile.run(rel); } };
    this._stmts.deleteFilesByPrefix = {
      run: (folder) => {
        for (const row of this._stmts.filesUnder.all(folder, `${folder.slice(0, -1)}0`)) this._found(row.rel_path, null);
        return deleteFilesByPrefix.run(folder, folder);
      },
    };
  }

  _upsertSearchDoc(refKey, kind, entityId, workId, textId, blockId, author, title, subtitle, date, content) {
    const rawContent = typeof content === 'string' ? content : '';
    const fullContent = /[^\x00-\x7f]/.test(rawContent) ? rawContent.normalize('NFC') : rawContent;
    const ftsTitle = typeof title === 'string' && /[^\x00-\x7f]/.test(title) ? title.normalize('NFC') : title;
    const ftsAuthor = typeof author === 'string' && /[^\x00-\x7f]/.test(author) ? author.normalize('NFC') : author;
    // Book chapters live on disk as JSON files; keep only the opening excerpt in search_docs
    // (used for graph tooltips) while feeding the full text into contentless search_fts so
    // book text is not duplicated in index.db.
    const storedContent =
      kind === 'book' && typeof refKey === 'string' && refKey.startsWith('text-file:') && fullContent.length > 520
        ? fullContent.slice(0, 520)
        : fullContent;
    const hasCjk =
      UNSPACED.test(fullContent) ||
      (typeof ftsTitle === 'string' && UNSPACED.test(ftsTitle)) ||
      (typeof ftsAuthor === 'string' && UNSPACED.test(ftsAuthor))
        ? 1
        : 0;
    const prev = this._stmts.getSearchDocId.get(refKey);
    if (prev) {
      this._stmts.deleteSearchFtsByRowid.run(prev.doc_id);
      this._stmts.updateSearchDoc.run(
        kind, entityId, workId, textId, blockId, ftsAuthor, ftsTitle, subtitle, date, storedContent, hasCjk, prev.doc_id
      );
      this._stmts.insertSearchFts.run(prev.doc_id, ...[ftsTitle, ftsAuthor, fullContent].map((said) => said && withJoined(bare(said))));
    } else {
      const info = this._stmts.insertSearchDoc.run(
        refKey, kind, entityId, workId, textId, blockId, ftsAuthor, ftsTitle, subtitle, date, storedContent, hasCjk
      );
      this._stmts.insertSearchFts.run(info.lastInsertRowid, ...[ftsTitle, ftsAuthor, fullContent].map((said) => said && withJoined(bare(said))));
    }
  }

  async _seedMissingWorkMetasAsync(diskBookDirs) {
    if (!Array.isArray(diskBookDirs) || diskBookDirs.length === 0 || this.closed || !this.db) return 0;
    const existingDirs = new Set(
      this.db.prepare('SELECT dir_name FROM works').all().map((r) => r.dir_name)
    );
    const missing = diskBookDirs.filter((d) => !existingDirs.has(d));
    if (missing.length === 0) return 0;

    const booksDir = path.join(this.archiveDir, 'books');
    const CHUNK = 48;
    let seeded = 0;
    for (let i = 0; i < missing.length; i += CHUNK) {
      if (this.closed || !this.db) break;
      const slice = missing.slice(i, i + CHUNK);
      const loaded = await mapConcurrent(slice, 32, async (dirName) => {
        const bookDir = path.join(booksDir, dirName);
        const rawMeta = await safeReadJson(path.join(bookDir, 'meta.json'), this.archiveDir, `books/${dirName}/meta.json`);
        if (rawMeta === UNREADABLE || !rawMeta || typeof rawMeta !== 'object' || Array.isArray(rawMeta)) return null;
        const coverInfo = rawMeta.cover ? await inspectCoverOnDisk(bookDir, rawMeta.cover) : null;
        return { dirName, rawMeta, workObj: normalizeWorkRecord(dirName, rawMeta, 0, coverInfo) };
      });
      const valid = loaded.filter(Boolean);
      if (valid.length > 0 && !this.closed && this.db) {
        this._runTx(() => {
          for (const { dirName, rawMeta, workObj } of valid) {
            this._stmts.upsertWork.run(
              sqlStr(dirName),
              sqlStr(workObj.id),
              sqlStr(workObj.title),
              sqlStr(workObj.short),
              sqlStr(workObj.author),
              sqlStr(workObj.authorSort),
              sqlNullableInt(workObj.year),
              sqlStr(workObj.yearLabel),
              sqlStr(workObj.acquired),
              sqlStr(workObj.status),
              sqlInt(workObj.words || 0),
              JSON.stringify(workObj),
              JSON.stringify(rawMeta)
            );
            seeded += 1;
          }
        });
      }
      await yieldEventLoop();
    }
    return seeded;
  }

  _ensureOpen() {
    if (this.closed) {
      throw new Error('ArchiveIndex is closed.');
    }
    if (!this.db) {
      this.open();
    } else if (!this.inMemory && !fs.existsSync(this.dbPath)) {
      try { this.db.close(); } catch {}
      this.db = null;
      this._stmts = null;
      this._hasSyncedOnce = false;
      this.open();
    }
  }

  hasCachedData() {
    this._ensureOpen();
    try {
      const row = this.db.prepare('SELECT 1 AS ok FROM files LIMIT 1').get();
      return Boolean(row && row.ok === 1);
    } catch (err) {
      if (isCorruptDbError(err)) {
        this._recoverFromCorruption();
        return false;
      }
      throw err;
    }
  }

  getIndexingState() {
    return {
      active: Boolean(this._coldIndexing.active),
      indexedWorks: this._coldIndexing.indexedWorks,
      totalWorks: this._coldIndexing.totalWorks,
      ...this._coldIndexing.notes,
    };
  }

  isColdIndexing() {
    return Boolean(this._coldIndexing.active);
  }

  // Only the count travels to the window. No filenames or further requests.
  readingNow() {
    if ((this.isColdIndexing() || this.folderList) && this._coldIndexing.notes?.totalNotes > 200) return this._coldIndexing.notes;
    return this._incoming || null;
  }

  importing(done, total) {
    if (total && this._incoming?.totalNotes) return; // the final report repeats the number copied
    this._incoming = total ? { files: done, total } : null;
    this.emit('reading', this.readingNow());
    if (!total && (this._watchDirtyPaths.size || this._watchNeedsFullScan)) this._scheduleWatchSync();
  }

  // notes.db holds the folder view and backlinks. It may finish after the
  // archive worker, even when that worker has no more rows to read.
  startFolderList(sync, { signal } = {}) {
    if (!this._largeFolder || this.folderList || signal?.aborted) return;
    this.setMeta('notes_list_pending', 'folder');
    // Two parsers competing with the first page and the graph cost more than the work
    // they save. Let the cold archive worker finish, and the page settle, before scanning
    // all notes a second time. Opening Notes or saving still runs at once, and closing ends the wait.
    const headStart = new Promise(resolve => {
      let timer = null;
      const done = () => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', done);
        if (this._cancelFolderList === done) this._cancelFolderList = null;
        resolve();
      };
      this._cancelFolderList = done;
      signal?.addEventListener('abort', done, { once: true });
      this.waitForColdIndex().then(() => {
        if (this.closed || signal?.aborted) return done();
        timer = setTimeout(done, 400);
        timer.unref?.();
      });
    });
    this.folderList = headStart.then(() => {
      if (this.closed || signal?.aborted) return;
      return sync();
    }).then(() => {
      if (!this.closed && !signal?.aborted) this.setMeta('notes_list_pending', '');
    }).catch(err => {
      if (!this.closed && err.name !== 'AbortError' && this.listenerCount('error')) this.emit('error', err);
    }).finally(() => {
      this.folderList = null;
      if (!this.closed) this.emit('reading', this.readingNow());
    });
  }

  async indexImportedNotes() {
    if (this.inMemory || this.readOnly || this.closed) return;
    await this.waitForColdIndex();
    if (this.closed) return;
    this.setMeta('notes_pending', 'folder');
    this._largeFolder = true;
    await this._startColdBackgroundSync([], true);
  }

  readingFolder() {
    return Boolean(this._incoming || this.folderList || (this.isColdIndexing() && (this._largeFolder || this._coldIndexing.notes?.totalNotes > 200)));
  }

  // On a small first visit wait for the books, but never hold up a search
  // for a folder. The window asks again when both indexes have finished.
  waitForSmallLibrary() {
    if (this.isColdIndexing() && !this.readingFolder() && this._coldIndexing.totalWorks <= 12) return this.waitForColdIndex();
  }

  isWorkFullyIndexed(workId) {
    if (!workId || this.closed || !this.db) return false;
    const raw = String(workId);
    const byEntity = this.db
      .prepare("SELECT 1 AS ok FROM files WHERE kind = 'book_meta' AND entity_id = ? LIMIT 1")
      .get(raw);
    if (byEntity && byEntity.ok === 1) return true;
    const byDir = this.db
      .prepare("SELECT 1 AS ok FROM files WHERE rel_path = ? AND kind = 'book_meta' LIMIT 1")
      .get(`books/${raw}/meta.json`);
    return Boolean(byDir && byDir.ok === 1);
  }

  async waitForColdIndex() {
    if (this._coldIndexPromise) {
      await this._coldIndexPromise.catch(() => {});
    }
  }

  async stopColdWorker() {
    const w = this._coldWorker;
    if (!w) return;
    this._coldWorker = null;
    this._coldIndexing.active = false;
    try { w.postMessage({ type: 'stop' }); } catch {}
    let timer = null;
    try {
      await Promise.race([
        new Promise((resolve) => w.once('exit', resolve)),
        new Promise((resolve) => { timer = setTimeout(resolve, 400); }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
    try { await w.terminate(); } catch {}
  }

  _startColdBackgroundSync(diskBookDirs, notesOnly = false) {
    if (this._coldIndexPromise) return this._coldIndexPromise;
    const totalWorks = diskBookDirs.length;
    const doneCount = this.db
      ? Number(this.db.prepare("SELECT COUNT(*) AS c FROM files WHERE kind = 'book_meta'").get()?.c || 0)
      : 0;
    this._coldBookDirs = new Set(diskBookDirs);
    this._coldIndexing = {
      active: true,
      indexedWorks: Math.min(doneCount, totalWorks),
      totalWorks,
    };

    // Prefer a dedicated worker thread on disk-backed WAL indexes so cold indexing of 10-500 books
    // never stalls the main HTTP server event loop (even during SQLite WAL checkpoints).
    if (!this.inMemory && !this.readOnly) {
      const t0 = performance.now();
      const workerPromise = new Promise((resolve) => {
        let settled = false;
        let doneMsg = null;
        const finish = () => {
          if (settled) return;
          settled = true;
          this._coldWorker = null;
          this._coldBookDirs = null;
          this._diskTextFileMap.clear();
          this._coldIndexing.active = false;
          this._coldIndexPromise = null;
          this.emit('reading', this.readingNow());
          resolve();
        };

        let worker;
        try {
          worker = new Worker(new URL('./index-worker.mjs', import.meta.url), {
            execArgv: [],
            workerData: {
              archiveDir: this.archiveDir,
              dbPath: this.dbPath,
              bookDirs: diskBookDirs,
              notesOnly,
            },
          });
          if (typeof worker.unref === 'function') worker.unref();
        } catch {
          finish();
          return;
        }
        this._coldWorker = worker;

        worker.on('message', (msg) => {
          if (!msg || this.closed) return;
          if (msg.type === 'notes') {
            this._coldIndexing.notes = { indexedNotes: msg.read, totalNotes: msg.total };
            if (notesOnly && this._incoming && msg.total > 200) this._incoming = this._coldIndexing.notes;
            this.emit('reading', this.readingNow());
            return;
          }
          if (msg.type === 'progress') {
            this._coldIndexing.indexedWorks = Math.min(totalWorks, msg.indexedWorks || this._coldIndexing.indexedWorks);
            this.emit('change', {
              changed: true,
              revision: typeof msg.revision === 'number' ? msg.revision : this.getRevision(),
              changes: Array.isArray(msg.changes) ? msg.changes : [],
              filesScanned: msg.filesScanned || 0,
              filesUpdated: msg.filesUpdated || 0,
              filesRemoved: msg.filesRemoved || 0,
              ms: Math.round((performance.now() - t0) * 10) / 10,
            });
          } else if (msg.type === 'done') {
            doneMsg = msg;
            this._coldIndexing.indexedWorks = totalWorks;
            this._coldIndexing.active = false;
          } else if (msg.type === 'error') {
            if (!this.closed && this.listenerCount('error') > 0) {
              this.emit('error', new Error(msg.message || 'Cold index worker error'));
            }
            finish();
          }
        });

        worker.on('error', (err) => {
          if (!this.closed && this.listenerCount('error') > 0) this.emit('error', err);
          finish();
        });

        worker.on('exit', () => {
          if (!this.closed && this.db && !this.inMemory && doneMsg) {
            if (!doneMsg.walTruncated) {
              // Never run blocking TRUNCATE/incremental_vacuum synchronously on the main HTTP thread;
              // PASSIVE checkpoints what is free without stalling concurrent requests.
              try { this.db.exec('PRAGMA wal_checkpoint(PASSIVE);'); } catch {}
            }
            this.emit('change', {
              changed: true,
              revision: typeof doneMsg.revision === 'number' ? doneMsg.revision : this.getRevision(),
              changes: [{ kind: 'index', action: 'ready', id: 'archive' }],
              filesScanned: 0,
              filesUpdated: 0,
              filesRemoved: 0,
              ms: Math.round((performance.now() - t0) * 10) / 10,
            });
          }
          finish();
        });
      });

      this._coldIndexPromise = workerPromise;
      return workerPromise;
    }

    const run = (async () => {
      const t0 = performance.now();
      let booksMutated = false;
      try {
        const existingFiles = new Map();
        if (this.closed || !this.db) return;
        for (const row of this._stmts.allFiles.all()) {
          existingFiles.set(row.rel_path, row);
        }

        // Remove any works whose folders vanished while closed
        const diskBookSet = new Set(diskBookDirs);
        const removedDirs = [];
        for (const [rel, row] of existingFiles) {
          if (row.kind === 'book_meta' || row.kind === 'book_text' || row.kind === 'book_cover') {
            const parts = rel.split('/');
            if (parts.length >= 2 && !diskBookSet.has(parts[1])) removedDirs.push(parts[1]);
          }
        }
        const uniqRemoved = [...new Set(removedDirs)];
        for (const dirName of uniqRemoved) {
          if (this.closed || !this.db) return;
          const res = this._runTx(() => this._deleteBookFromDb(dirName));
          if (res && res.removed > 0) {
            booksMutated = true;
            const rev = this._bumpRevision();
            this.emit('change', {
              changed: true,
              revision: rev,
              changes: res.changes,
              filesScanned: 1,
              filesUpdated: 0,
              filesRemoved: res.removed,
              ms: Math.round((performance.now() - t0) * 10) / 10,
            });
          }
          await yieldEventLoop();
        }

        let indexedCount = 0;
        for (let i = 0; i < diskBookDirs.length; i++) {
          if (this.closed || !this.db) return;
          const dirName = diskBookDirs[i];
          const prep = await this._prepareBookChanges(dirName, this._rowsOfBook(dirName));
          if (this.closed || !this.db) return;
          if (prep.hasChanges) {
            const applied = await this._applyPreparedBookSliced(prep);
            if (this.closed || !this.db) return;
            if (applied.updated > 0 || applied.removed > 0) {
              booksMutated = true;
              const rev = this._bumpRevision();
              indexedCount += 1;
              this._coldIndexing.indexedWorks = Math.min(totalWorks, indexedCount);
              this.emit('change', {
                changed: true,
                revision: rev,
                changes: applied.changes,
                filesScanned: prep.scanned,
                filesUpdated: applied.updated,
                filesRemoved: applied.removed,
                ms: Math.round((performance.now() - t0) * 10) / 10,
              });
            } else {
              indexedCount += 1;
              this._coldIndexing.indexedWorks = Math.min(totalWorks, indexedCount);
            }
          } else {
            indexedCount += 1;
            this._coldIndexing.indexedWorks = Math.min(totalWorks, indexedCount);
          }
          await yieldEventLoop();
        }

        if (this.closed || !this.db) return;
        if (booksMutated) {
          this._reconcileAnnotationsIfNeeded();
          await yieldEventLoop();
        }

        // Also sync linked notes in small non-blocking slices
        if (this.closed || !this.db) return;
        const lnFiles = new Map();
        for (const row of this._stmts.allFiles.all()) {
          if (row.kind === 'linked_note') lnFiles.set(row.rel_path, row);
        }
        const lnRes = await this._syncLinkedNotes(lnFiles, null, (indexedNotes, totalNotes) => {
          this._coldIndexing.notes = { indexedNotes, totalNotes };
        });
        if (this.closed || !this.db) return;
        if (lnRes.updated > 0 || lnRes.removed > 0) {
          const rev = this._bumpRevision();
          this.emit('change', {
            changed: true,
            revision: rev,
            changes: lnRes.changes,
            filesScanned: lnRes.scanned,
            filesUpdated: lnRes.updated,
            filesRemoved: lnRes.removed,
            ms: Math.round((performance.now() - t0) * 10) / 10,
          });
        }
      } catch (err) {
        if (!this.closed && this.listenerCount('error') > 0) this.emit('error', err);
      } finally {
        this._coldBookDirs = null;
        this._diskTextFileMap.clear();
        this._coldIndexing.active = false;
        this._coldIndexPromise = null;
        if (!this.closed && this.db) {
          const rev = this._bumpRevision();
          this.emit('change', {
            changed: true,
            revision: rev,
            changes: [{ kind: 'index', action: 'ready', id: 'archive' }],
            filesScanned: 0,
            filesUpdated: 0,
            filesRemoved: 0,
            ms: Math.round((performance.now() - t0) * 10) / 10,
          });
        }
      }
    })();

    this._coldIndexPromise = run;
    return run;
  }

  async _findBookDirOnDisk(workOrTextId) {
    if (!workOrTextId) return null;
    const raw = String(workOrTextId).trim();
    if (!raw) return null;

    // Fast O(1) lookup against already-seeded SQLite works rows before scanning disk meta.json files.
    if (!this.closed && this.db) {
      try {
        const direct = this._stmts.getWorkById.get(raw) || this._stmts.getWorkByDir.get(raw);
        if (direct && direct.dir_name) return direct.dir_name;
        if (raw.startsWith('t-')) {
          const allWorks = this.db.prepare('SELECT dir_name, id FROM works').all();
          let bestDir = null;
          let bestLen = -1;
          for (const w of allWorks) {
            const p1 = `t-${String(w.id || '').replace(/^w-/, '')}-`;
            const p2 = `t-${String(w.dir_name || '').replace(/^w-/, '')}-`;
            if (p1.length > 3 && raw.startsWith(p1) && p1.length > bestLen) {
              bestLen = p1.length;
              bestDir = w.dir_name;
            }
            if (p2.length > 3 && raw.startsWith(p2) && p2.length > bestLen) {
              bestLen = p2.length;
              bestDir = w.dir_name;
            }
          }
          if (bestDir) return bestDir;
        }
      } catch {}
    }

    const booksBase = path.join(this.archiveDir, 'books');
    const dirs = (await safeReadDir(booksBase))
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
      .sort(naturalSort);
    if (dirs.length === 0) return null;

    if (dirs.includes(raw)) return raw;
    if (raw.startsWith('t-')) {
      const noT = raw.slice(2);
      const lastDash = noT.lastIndexOf('-');
      const stem = lastDash > 0 ? noT.slice(0, lastDash) : noT;
      if (dirs.includes(`w-${stem}`)) return `w-${stem}`;
      if (dirs.includes(stem)) return stem;
    }

    for (const dirName of dirs) {
      const meta = await safeReadJson(path.join(booksBase, dirName, 'meta.json'), this.archiveDir, `books/${dirName}/meta.json`);
      if (!meta || typeof meta !== 'object') continue;
      const wid = typeof meta.id === 'string' && meta.id ? meta.id : dirName;
      if (wid === raw || (raw.startsWith('t-') && raw.startsWith(`t-${wid.replace(/^w-/, '')}-`))) {
        return dirName;
      }
    }
    return null;
  }

  /**
   * Read-only async disk fallback while the cold-index worker is still running,
   * so opening any book or chapter never takes a SQLite write lock against the worker.
   */
  async readWorkFromDiskAsync(workId) {
    const dirName = await this._findBookDirOnDisk(workId);
    if (!dirName) return null;
    const bookDir = path.join(this.archiveDir, 'books', dirName);
    const rawMeta = await safeReadJson(path.join(bookDir, 'meta.json'), this.archiveDir, `books/${dirName}/meta.json`);
    if (!rawMeta || typeof rawMeta !== 'object' || Array.isArray(rawMeta)) return null;
    const coverInfo = rawMeta.cover ? await inspectCoverOnDisk(bookDir, rawMeta.cover) : null;
    const work = normalizeWorkRecord(dirName, rawMeta, 0, coverInfo);
    const textFiles = (await safeReadDir(path.join(bookDir, 'text')))
      .filter((d) => d.isFile() && d.name.toLowerCase().endsWith('.json'))
      .map((d) => d.name)
      .sort(naturalSort);
    work.chapterCount = textFiles.length;
    work.anchorTexts = [];
    work.annotationsInCorpus = 0;
    work.annotationCount = 0;
    return work;
  }

  async readWorkTextsFromDiskAsync(workId, { includeBlocks = false } = {}) {
    const dirName = await this._findBookDirOnDisk(workId);
    if (!dirName) return [];
    const bookDir = path.join(this.archiveDir, 'books', dirName);
    const rawMeta = await safeReadJson(path.join(bookDir, 'meta.json'), this.archiveDir, `books/${dirName}/meta.json`);
    if (!rawMeta || typeof rawMeta !== 'object' || Array.isArray(rawMeta)) return [];
    const textDir = path.join(bookDir, 'text');
    const textFiles = (await safeReadDir(textDir))
      .filter((d) => d.isFile() && d.name.toLowerCase().endsWith('.json'))
      .map((d) => d.name)
      .sort(naturalSort);
    const out = [];
    for (let i = 0; i < textFiles.length; i += ASYNC_BLOCK_READ_BATCH) {
      const slice = textFiles.slice(i, i + ASYNC_BLOCK_READ_BATCH);
      const batch = await Promise.all(
        slice.map(async (fileName, offset) => {
          const ch = await safeReadJson(path.join(textDir, fileName), this.archiveDir, `books/${dirName}/text/${fileName}`);
          if (!ch || typeof ch !== 'object' || Array.isArray(ch)) return null;
          const rec = normalizeTextRecord(rawMeta, dirName, fileName, i + offset, ch);
          if (this._coldIndexing.active && rec.id) {
            this._diskTextFileMap.set(rec.id, { dirName, fileName });
          }
          return {
            ...(rec.extra || {}),
            id: rec.id,
            workId: rec.workId,
            title: rec.title,
            label: rec.label,
            short: rec.short,
            form: rec.form,
            author: rec.author,
            translator: rec.translator,
            source: rec.source,
            words: rec.words,
            chars: rec.chars,
            blockCount: rec.blockCount,
            paragraphs: rec.paragraphs,
            speeches: rec.speeches,
            stanzas: rec.stanzas,
            lines: rec.lines,
            blocks: includeBlocks ? rec.blocks : [],
            footnotes: includeBlocks ? rec.footnotes : [],
            ...(includeBlocks ? {} : { _blocksLoaded: false }),
          };
        })
      );
      for (const item of batch) if (item) out.push(item);
      await yieldEventLoop();
    }
    return out;
  }

  async readTextFromDiskAsync(textId) {
    const cachedLoc = this._diskTextFileMap.get(textId);
    const dirName = (cachedLoc && cachedLoc.dirName) || (await this._findBookDirOnDisk(textId));
    if (!dirName) return null;
    const bookDir = path.join(this.archiveDir, 'books', dirName);
    const rawMeta = await safeReadJson(path.join(bookDir, 'meta.json'), this.archiveDir, `books/${dirName}/meta.json`);
    if (!rawMeta || typeof rawMeta !== 'object' || Array.isArray(rawMeta)) return null;
    const textDir = path.join(bookDir, 'text');
    const textFiles = (await safeReadDir(textDir))
      .filter((d) => d.isFile() && d.name.toLowerCase().endsWith('.json'))
      .map((d) => d.name)
      .sort(naturalSort);
    if (textFiles.length === 0) return null;

    // Fast guess from cached location or trailing chapter number (e.g. t-moby-dick-1 -> 001.json) before scanning
    const numMatch = /-(\d+)$/.exec(String(textId));
    const guessFile = (cachedLoc && cachedLoc.fileName) || (numMatch ? `${String(Number(numMatch[1])).padStart(3, '0')}.json` : null);
    const tryOrder = [];
    if (guessFile && textFiles.includes(guessFile)) tryOrder.push(guessFile);
    for (const f of textFiles) if (f !== guessFile) tryOrder.push(f);

    for (const fileName of tryOrder) {
      const ch = await safeReadJson(path.join(textDir, fileName), this.archiveDir, `books/${dirName}/text/${fileName}`);
      if (!ch || typeof ch !== 'object' || Array.isArray(ch)) continue;
      const seq = textFiles.indexOf(fileName);
      const rec = normalizeTextRecord(rawMeta, dirName, fileName, seq, ch);
      if (rec.id !== textId) continue;
      const prevId = seq > 0
        ? (await safeReadJson(path.join(textDir, textFiles[seq - 1])))?.id || null
        : null;
      const nextId = seq + 1 < textFiles.length
        ? (await safeReadJson(path.join(textDir, textFiles[seq + 1])))?.id || null
        : null;
      return {
        ...(rec.extra || {}),
        id: rec.id,
        workId: rec.workId,
        title: rec.title,
        label: rec.label,
        short: rec.short,
        form: rec.form,
        author: rec.author,
        translator: rec.translator,
        source: rec.source,
        words: rec.words,
        chars: rec.chars,
        blockCount: rec.blockCount,
        paragraphs: rec.paragraphs,
        speeches: rec.speeches,
        stanzas: rec.stanzas,
        lines: rec.lines,
        blocks: rec.blocks,
        footnotes: rec.footnotes,
        prevId,
        nextId,
        annotations: [],
      };
    }
    return null;
  }

  /**
   * Warm start for a live server:
   * - On a warm archive with all books indexed, synchronously reconciles editable folders and
   *   book meta.json files, and schedules a quiet background stat sweep after 1.5 s.
   * - On a cold archive (or resuming an interrupted cold index), synchronously indexes small
   *   editable folders and streams book indexing in small <= 16 ms non-blocking slices so the
   *   window draws at once and the Library fills live as books are read.
   */
  async warmStart({ watch = true } = {}) {
    this._ensureOpen();
    if (watch) this.startWatching();
    const booksBase = path.join(this.archiveDir, 'books');
    const diskBookDirs = (await safeReadDir(booksBase))
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
      .sort(naturalSort);

    if (this.hasCachedData()) {
      this._hasSyncedOnce = true;
      const indexedBookMeta = new Set(
        this.db.prepare("SELECT rel_path FROM files WHERE kind = 'book_meta'").all().map((r) => r.rel_path)
      );
      const unfinishedDirs = diskBookDirs.filter((d) => !indexedBookMeta.has(`books/${d}/meta.json`));
      const hasUnfinishedBooks = unfinishedDirs.length > 0;

      const pending = this.getMeta('notes_list_pending') || this.getMeta('notes_pending');
      this._largeFolder = pending === 'folder';
      if ((hasUnfinishedBooks && diskBookDirs.length > 3) || pending) {
        // Resuming an interrupted cold index (or many newly dropped book folders):
        // sync editable folders and seed any missing work metadata so the full Library draws
        // immediately, then resume book chapter indexing progressively in the background.
        await this.sync({
          dirtyPaths: new Set([
            'notes',
            'manuscripts',
            'memory/yours',
            'memory/her',
            'memory/agents',
            'summons',
            'state.json',
          ]),
        });
        await this._seedMissingWorkMetasAsync(diskBookDirs);
        const bgPromise = this._startColdBackgroundSync(diskBookDirs);
        await Promise.race([
          bgPromise,
          new Promise((resolve) => {
            const t = setTimeout(resolve, COLD_HEADSTART_MS);
            if (typeof t.unref === 'function') t.unref();
          }),
        ]);
        return { warm: true, resuming: true, revision: this.getRevision() };
      }

      // Synchronously reconcile all editable/human-authored folders and book meta.json files first
      // so offline or just-finished edits to books metadata, manuscripts, notes, memories,
      // agent memory, summons, or state are immediately visible on the first request.
      await this.sync({
        dirtyPaths: new Set([
          'books:meta',
          'notes',
          'manuscripts',
          'memory/yours',
          'memory/her',
          'memory/agents',
          'summons',
          'state.json',
        ]),
      });
      // Reconcile read-only book chapter files and large linked-note folders quietly after startup
      // so initial Library open, first chapter read, and first search never contend with a full stat walk.
      if (this._warmBgTimer) {
        clearTimeout(this._warmBgTimer);
        this._warmBgTimer = null;
      }
      this._warmBgTimer = setTimeout(() => {
        this._warmBgTimer = null;
        if (this.closed) return;
        this._warmReconciling = true;
        this._sweepQuietly()
          .catch((err) => {
            if (!this.closed && this.listenerCount('error') > 0) this.emit('error', err);
          })
          .finally(() => {
            this._warmReconciling = false;
          });
      }, 4000);
      if (typeof this._warmBgTimer.unref === 'function') {
        this._warmBgTimer.unref();
      }
      return { warm: true, revision: this.getRevision() };
    }

    // Cold archive (no cached index yet): sync small editable folders right away, then index books
    // progressively in small non-blocking slices so the server listens and draws immediately.
    this._hasSyncedOnce = true;
    await this.sync({
      dirtyPaths: new Set([
        'notes',
        'manuscripts',
        'memory/yours',
        'memory/her',
        'memory/agents',
        'summons',
        'state.json',
      ]),
    });

    // A first archive can be a folder of notes without a single book.
    const manyNotes = this._largeFolder = (await walkLinkedNoteFiles(path.join(this.archiveDir, 'memory', 'notes'), 201)).length > 200;
    if (diskBookDirs.length <= 3 && !manyNotes) {
      // Tiny archive (0-3 books): complete sliced async indexing directly without worker spawn overhead.
      const res = await this.sync({ force: true });
      return { warm: false, ...res };
    }

    // On a fresh cache the current naming convention applies from the first row.
    // A restart can then keep completed batches and finish resolving the links.
    this.setMeta('notes_called_by', 'file, 2');
    this.setMeta('notes_pending', manyNotes ? 'folder' : '1');
    // Seed all book metadata rows from the small books/*/meta.json files first so the Library
    // displays every book immediately while chapters and full-text search index in the worker.
    await this._seedMissingWorkMetasAsync(diskBookDirs);

    const bgPromise = this._startColdBackgroundSync(diskBookDirs);
    await Promise.race([
      bgPromise,
      new Promise((resolve) => {
        const t = setTimeout(resolve, COLD_HEADSTART_MS);
        if (typeof t.unref === 'function') t.unref();
      }),
    ]);
    return { warm: false, indexing: this.getIndexingState(), revision: this.getRevision() };
  }

  /**
   * The quiet sweep after a warm start: everything on disk compared with the index, each book in its
   * own place in the queue. Whatever is asked for or saved meanwhile goes in between, instead of
   * waiting until thousands of chapter files have been looked at.
   */
  async _sweepQuietly() {
    const onDisk = (await safeReadDir(path.join(this.archiveDir, 'books')))
      .filter((d) => d.isDirectory())
      .map((d) => d.name);
    if (this.closed || !this.db) return;
    const indexed = this.db.prepare('SELECT dir_name FROM works').all().map((r) => r.dir_name);
    const inQueue = async (work) => {
      const task = this._syncQueue.then(work);
      this._syncQueue = task.catch(() => {});
      return task;
    };
    const found = { changes: [], filesScanned: 0, filesUpdated: 0, filesRemoved: 0, since: performance.now() };
    try {
      for (const dirName of new Set([...onDisk, ...indexed])) {
        await inQueue(() => this._sweepBook(dirName, found));
        if (this.closed) return;
        if (performance.now() - found.since > SWEEP_TELLS_EVERY_MS) this._tellOfSweep(found);
        await yieldEventLoop();
      }
      // The marks are matched with their books once, after the last book, also when an earlier sweep was cut short.
      await inQueue(() => {
        if (!this.closed && this.db && this.getMeta('marks_due')) found.changes.push(...this._reconcileAnnotationsIfNeeded());
      });
      this._tellOfSweep(found);
    } catch (err) {
      if (this.closed) return;
      if (isCorruptDbError(err)) {
        await this.sync({ force: true });
        return;
      }
      throw err;
    }
    await this.sync({ dirtyPaths: new Set(['notes', 'manuscripts', 'memory', 'summons', 'state.json']) });
  }

  async _sweepBook(dirName, found) {
    if (this.closed || !this.db) return;
    const { scanned, updated, removed, changes } = await this._syncSingleBook(dirName, this._rowsOfBook(dirName));
    if (this.closed || !this.db || (changes.length === 0 && updated === 0 && removed === 0)) return;
    found.changes.push(...changes);
    found.filesScanned += scanned;
    found.filesUpdated += updated;
    found.filesRemoved += removed;
  }

  /** Many books may have changed at once: the window hears of them together, now and then, not of each. */
  _tellOfSweep(found) {
    const { since, ...told } = found;
    const now = performance.now();
    if (told.changes.length === 0 && told.filesUpdated === 0 && told.filesRemoved === 0) return;
    Object.assign(found, { changes: [], filesScanned: 0, filesUpdated: 0, filesRemoved: 0, since: now });
    if (this.closed || !this.db) return;
    this.emit('change', { changed: true, revision: this._bumpRevision(), ...told, ms: Math.round((now - since) * 100) / 100 });
  }

  _rowsOfBook(dirName) {
    return this._rowsUnder(`books/${dirName}`);
  }

  _rowsUnder(folder) {
    if (this.closed || !this.db) return new Map();
    // '0' is the character after '/', so this is every file in the folder and in no other.
    const rows = this._stmts.filesUnder.all(`${folder}/`, `${folder}0`);
    return new Map(rows.map((row) => [row.rel_path, row]));
  }

  /**
   * What is known of every file, for a change of a few. One is looked up by itself, for in a big library all of them take
   * longer to read than what you save takes to write. They are read when somebody goes through them.
   */
  _knownFiles() {
    let all = null;
    const open = () => !this.closed && this.db; // it may be closed while a change is still being read from the disk
    const every = () => (all ||= new Map(open() ? this._stmts.allFiles.all().map((row) => [row.rel_path, row]) : []));
    const get = (rel) => (all ? all.get(rel) : open() ? this._stmts.fileByPath.get(rel) : undefined);
    return { get, has: (rel) => Boolean(get(rel)), keys: () => every().keys(), [Symbol.iterator]: () => every()[Symbol.iterator]() };
  }

  getRevision() {
    this._ensureOpen();
    const row = this._stmts.getMeta.get('revision');
    return row ? Number(row.value) || 0 : 0;
  }

  _bumpRevision() {
    const next = this.getRevision() + 1;
    this._stmts.setMeta.run('revision', String(next));
    return next;
  }

  getMeta(key) {
    this._ensureOpen();
    const row = this._stmts.getMeta.get(sqlStr(key));
    return row ? row.value : null;
  }

  setMeta(key, value) {
    this._ensureOpen();
    this._stmts.setMeta.run(sqlStr(key), sqlStr(value));
  }

  /**
   * Synchronize the SQLite cache with the plain files on disk.
   * Only reads and updates files whose mtime or size changed (or that were added/removed).
   * Automatically recovers and rebuilds if the SQLite file is corrupted mid-file.
   */
  async flushPendingSync() {
    while (this._syncPromise) {
      try {
        await this._syncPromise;
      } catch {
        break;
      }
    }
  }

  _hasPendingMutations() {
    return this._pendingFullMutations > 0 || this._pendingMutationScopes.size > 0;
  }

  /** The scopes in which a request may be writing files that nobody will name. */
  _untoldScopes() {
    return [...this._pendingMutationScopes].filter(([scope, n]) => n > (this._saidScopes.get(scope) || 0)).map(([scope]) => scope);
  }

  sync(opts = {}) {
    if (
      (this._warmReconciling || this._coldIndexing.active) &&
      this.watching &&
      this._hasSyncedOnce &&
      !this._hasPendingMutations() &&
      !opts.force &&
      !opts.dirtyPaths &&
      !this._watchNeedsFullScan &&
      this._watchDirtyPaths.size === 0
    ) {
      return Promise.resolve({
        changed: false,
        revision: this.getRevision(),
        changes: [],
        filesScanned: 0,
        filesUpdated: 0,
        filesRemoved: 0,
        ms: 0,
      });
    }
    const task = this._syncQueue.then(() => this._doSyncWithRecovery(opts));
    this._syncQueue = task.catch(() => {});
    return task;
  }

  async _doSyncWithRecovery(opts = {}) {
    try {
      return await this._doSync(opts);
    } catch (err) {
      if (!this.closed && isCorruptDbError(err)) {
        this._recoverFromCorruption();
        return this._doSync({ ...opts, force: true, dirtyPaths: null });
      }
      throw err;
    }
  }

  /** `said`: the request will say itself which files it changed, so whoever asks meanwhile need not look through its whole scope. */
  beginMutation(dirtyPaths = null, { said = false } = {}) {
    if (dirtyPaths && dirtyPaths.length > 0) {
      for (const p of dirtyPaths) {
        const key = toPosixRel(p);
        this._pendingMutationScopes.set(key, (this._pendingMutationScopes.get(key) || 0) + 1);
        if (said) this._saidScopes.set(key, (this._saidScopes.get(key) || 0) + 1);
      }
    } else {
      this._pendingFullMutations += 1;
    }
    this._recentMutations.push({ scopes: dirtyPaths?.length ? dirtyPaths.map(toPosixRel) : null, said, until: Date.now() + LEAVE_TO_REQUEST_MS });
  }

  /**
   * Before a request writes, what others changed before it goes into the index, so that both are not told of as one. The
   * request waits only a little for that: with thousands of files on their way your words come first. Whose a change is
   * is known of each file (writers.mjs), so nothing is told wrongly after that either.
   */
  async flushWatchChanges() {
    let timer = null;
    const enough = new Promise((resolve) => { timer = setTimeout(resolve, FLUSH_MOST_MS, null); });
    return Promise.race([this._flushWatchChanges(), enough]).finally(() => clearTimeout(timer));
  }

  async _flushWatchChanges() {
    if (this.closed) return null;
    if (this._watchTimer) {
      clearTimeout(this._watchTimer);
      this._watchTimer = null;
    }
    // Wait for any watcher scan already in flight inside _syncQueue so it cannot pick up a
    // subsequent HTTP write without its clientId.
    await this._syncQueue;
    if (this.closed) return null;
    if (this._watchNeedsFullScan) {
      if (this._incoming) return null;
      return (this._flushingAll ||= this.sync({ clientId: null }).finally(() => { this._flushingAll = null; }));
    }
    const others = [...this._watchDirtyPaths].filter((wp) => !this._isBrought(wp));
    if (others.length < this._watchDirtyPaths.size) this._scheduleWatchSync(); // the rest is taken in by itself
    if (others.length === 0) return null;
    for (const wp of others) this._watchDirtyPaths.delete(wp);
    return this.sync({ dirtyPaths: new Set(others), clientId: null });
  }

  /**
   * `wrote`: the files the request has written, so that those no table holds are told of as well. `said`: it has said
   * itself which file it changed (`notifyArchiveChanged`), so its scope is not looked through. `begun`: false when it never
   * began one, as when you write in a note.
   */
  async finishMutation(dirtyPaths = null, { clientId = null, wrote = [], said = false, begun = true } = {}) {
    if (!begun) return void await this._syncQueue; // until then it is known who wrote it
    const normalizedPaths = dirtyPaths && dirtyPaths.length > 0 ? dirtyPaths.map(toPosixRel) : null;
    if (normalizedPaths) {
      for (const key of normalizedPaths) {
        const cur = this._pendingMutationScopes.get(key) || 0;
        if (cur <= 1) this._pendingMutationScopes.delete(key);
        else this._pendingMutationScopes.set(key, cur - 1);
        if (said) this._saidScopes.set(key, Math.max(0, (this._saidScopes.get(key) || 0) - 1));
      }
    } else {
      this._pendingFullMutations = Math.max(0, this._pendingFullMutations - 1);
    }
    const mine = this._recentMutations.findLastIndex((m) => String(m.scopes) === String(normalizedPaths) && m.said === said);
    if (mine !== -1) this._recentMutations.splice(mine, 1);

    if (said) {
      await this._syncQueue;
      if (!this.closed && !this._hasPendingMutations() && (this._watchDirtyPaths.size > 0 || this._watchNeedsFullScan)) this._scheduleWatchSync();
      return null;
    }

    let result;
    let others = [];
    if (normalizedPaths) {
      // Remove already-queued watch notices covered by this mutation's scope BEFORE running sync,
      // so any external file notice arriving during sync is preserved and flushed afterwards.
      const clearedPaths = [];
      for (const wp of [...this._watchDirtyPaths]) {
        const covered = normalizedPaths.some(
          (sp) =>
            wp === sp ||
            wp.startsWith(`${sp}/`) ||
            (sp === 'books:meta' && (wp === 'books' || wp.startsWith('books/')))
        );
        if (covered) {
          this._watchDirtyPaths.delete(wp);
          clearedPaths.push(wp);
        }
      }
      // Sync ONLY this mutation's own scope, so that unrelated hand edits in _watchDirtyPaths are never merged into it.
      try {
        others = clearedPaths.filter((rel) => isUntabled(rel) || maybeSecond(rel));
        result = await this.sync({ dirtyPaths: new Set(normalizedPaths), clientId: clientId || null });
      } catch (err) {
        for (const wp of clearedPaths) this._watchDirtyPaths.add(wp);
        throw err;
      }
    } else {
      const clearedPaths = [...this._watchDirtyPaths];
      const hadFullScan = this._watchNeedsFullScan;
      this._watchDirtyPaths.clear();
      this._watchNeedsFullScan = false;
      try {
        others = clearedPaths.filter((rel) => isUntabled(rel) || maybeSecond(rel));
        result = await this.sync({ force: true, clientId: clientId || null, missed: hadFullScan });
      } catch (err) {
        for (const wp of clearedPaths) this._watchDirtyPaths.add(wp);
        if (hadFullScan) this._watchNeedsFullScan = true;
        throw err;
      }
    }

    await this.tellOf(wrote, others);
    if (!this.closed && !this._hasPendingMutations() && (this._watchDirtyPaths.size > 0 || this._watchNeedsFullScan)) {
      this._scheduleWatchSync();
    }
    return result;
  }

  /** These were told of by whoever wrote them, `[{ kind, id }]`: the watcher finds their files, and says nothing of them. */
  toldBy(changes) {
    for (const { kind, id } of changes) {
      const rel = kind === 'errand' ? `errands/${id}.json` : kind === 'discovery' ? `discoveries/${id}.json` : '';
      if (!id || !toldOf(rel)) continue;
      try {
        const st = fs.statSync(path.join(this.archiveDir, rel), { throwIfNoEntry: false });
        this._told.set(rel, st ? stateOf(st.mtimeMs, st.size) : null);
      } catch {} // then it is told of twice
    }
  }

  /** Tells of these files, as far as no table holds them. `others` are paths in the archive already. */
  async tellOf(files, others = []) {
    const rels = files.map((file) => toPosixRel(path.relative(this.archiveDir, file))).filter(toldOf);
    if (rels.length || others.length) await this.sync({ dirtyPaths: new Set([...rels, ...others]), clientId: null });
  }

  async _doSync(opts = {}) {
    this._gone.clear();
    this._foundBy.clear();
    if (this.closed) {
      return { changed: false, revision: 0, changes: [], filesScanned: 0, filesUpdated: 0, filesRemoved: 0, ms: 0 };
    }
    const t0 = performance.now();
    this._ensureOpen();

    // What a request that runs for long writes comes by the watcher: its whole scope is looked through when it is done.
    const scopes = this._untoldScopes().filter((scope) => !this.watching || this._isLeftToRequest(scope, { untold: true }));
    const hasPending = this._pendingFullMutations > 0 || scopes.length > 0;
    if (
      this.watching &&
      this._hasSyncedOnce &&
      !hasPending &&
      !opts.force &&
      !opts.dirtyPaths &&
      !this._watchNeedsFullScan &&
      this._watchDirtyPaths.size === 0
    ) {
      return {
        changed: false,
        revision: this.getRevision(),
        changes: [],
        filesScanned: 0,
        filesUpdated: 0,
        filesRemoved: 0,
        ms: Math.round((performance.now() - t0) * 100) / 100,
      };
    }

    const clientId = opts.clientId || null;

    let missed = Boolean(opts.missed);
    let second = missed; // whether to look for second versions, though the files are not known
    let dirtySet = null;
    let untold = []; // what was found and no table holds: reading the whole archive says nothing of it
    if (opts.dirtyPaths && opts.dirtyPaths.size > 0 && !opts.force && this._hasSyncedOnce) {
      dirtySet = new Set(opts.dirtyPaths);
    } else if (
      this._hasSyncedOnce &&
      !opts.force &&
      !this._watchNeedsFullScan &&
      this._pendingFullMutations === 0 &&
      (this._watchDirtyPaths.size > 0 || scopes.length > 0)
    ) {
      dirtySet = new Set([...this._watchDirtyPaths].filter((wp) => !this._isBrought(wp)).concat(scopes));
      for (const wp of dirtySet) this._watchDirtyPaths.delete(wp);
      if (dirtySet.size === 0) return { changed: false, revision: this.getRevision(), changes: [], filesScanned: 0, filesUpdated: 0, filesRemoved: 0, ms: 0 };
    } else {
      missed ||= this._watchNeedsFullScan;
      second = missed || [...this._watchDirtyPaths].some(maybeSecond);
      if (!missed) untold = [...new Set([...this._watchDirtyPaths, ...[...(opts.dirtyPaths || [])].map(toPosixRel)])].filter(isUntabled);
      this._watchDirtyPaths.clear();
      this._watchNeedsFullScan = false;
    }

    if (dirtySet && dirtySet.size > 0) {
      if ((this._coldIndexing.active || this._incoming) && !opts.dirtyPaths) {
        for (const p of [...dirtySet]) {
          if (this._coldIndexing.active && (p === 'books' || p.startsWith('books/'))) dirtySet.delete(p);
          if (this._incoming && (p === 'memory/notes' || p.startsWith('memory/notes/'))) dirtySet.delete(p);
        }
        if (dirtySet.size === 0) {
          return {
            changed: false,
            revision: this.getRevision(),
            changes: [],
            filesScanned: 0,
            filesUpdated: 0,
            filesRemoved: 0,
            ms: Math.round((performance.now() - t0) * 100) / 100,
          };
        }
      }
      return this._doTargetedSync(dirtySet, t0, clientId);
    }
    if (this._coldIndexing.active) {
      // While the cold-index worker owns `books/`, never walk pre-existing unindexed books on the main thread.
      // Forced syncs still check `books:meta` so newly added, modified, or removed books sync immediately
      // while `_doTargetedSync` skips untouched books in `_coldBookDirs`.
      const scopes = ['notes', 'manuscripts', 'memory/yours', 'memory/her', 'memory/agents', 'summons', 'state.json', ...untold];
      if (opts.force) scopes.unshift('books:meta');
      return this._doTargetedSync(new Set(scopes), t0, clientId);
    }
    // Nobody can say which files the watcher missed: a window reads again what it shows of these.
    if (missed) await notifySourceFileChanged(this.archiveDir);
    const news = missed ? [...TOLD_OF.map(([kind]) => kind), 'note-file'].map((kind) => ({ kind, action: 'updated', id: '' })) : await this._newsBeside(untold);
    if (second) {
      news.push(...(await this._secondVersions([], true)).changes);
      this._foundBy.add(null); // nobody knows whose they are
    }
    return this._doFullStatSync(t0, news);
  }

  /**
   * What is new of second versions, when one of these paths is a sync program's copy, a placeholder, or has git's
   * conflict markers in it; `sure`: look in any case. Ordinary edits are not kept waiting by it.
   */
  async _secondVersions(paths, sure = false) {
    const changes = [];
    invalidateSyncCache(this.archiveDir);
    const rels = [...paths].map(toPosixRel);
    const folders = new Map(); // folder -> the names in it, read once
    let look = sure || rels.some(surelySecond);
    if (!look) await mapConcurrent(rels, STAT_CONCURRENCY, async (rel) => {
      if (look) return;
      if (maybeSecond(rel) && await this._isCopyHere(rel, folders)) { look = true; return; }
      const lower = rel.toLowerCase();
      if (!(lower.endsWith('.md') || lower.endsWith('.jsonl') || lower === 'state.json' || lower === 'privacy/exclusions.json' || madeOf(rel))) return;
        try {
          const abs = path.join(this.archiveDir, ...rel.split('/'));
          const st = await safeStat(abs);
        if (st && st.isFile() && st.size > 0 && st.size <= 4 * 1024 * 1024 && (await fsp.readFile(abs, 'utf8')).includes('<<<<<<<')) look = true;
        } catch {}
    });
    if (!look) return { changes, merged: [] };
    try {
      const { status, conflicts } = await reconcileSyncArchive(this.archiveDir, { autoMerge: true, cleanCache: false });
      if (status.autoMerged > 0) changes.push({ kind: 'sync', action: 'merged', count: status.autoMerged });
      for (const c of conflicts) {
        changes.push({ kind: 'sync', action: 'conflict', id: c.id, relPath: c.relPath, otherRelPath: c.otherRelPath, conflictsCount: conflicts.length });
      }
      // The last second version is gone: say so too, or an open window goes on showing it.
      if (!conflicts.length) changes.push({ kind: 'sync', action: 'resolved' });
      return { changes, merged: status.mergedRelPaths || [] };
    } catch {
      return { changes, merged: [] }; // the index goes on without it
    }
  }

  /** "Week 2.md" is a name you give as well: a copy, also one that has just gone, has its original beside it. */
  async _isCopyHere(rel, folders) {
    const dir = path.posix.dirname(rel) === '.' ? '' : path.posix.dirname(rel);
    const name = path.posix.basename(rel);
    const dirAbs = path.join(this.archiveDir, dir);
    if (!folders.has(dir)) folders.set(dir, safeReadDir(dirAbs).then((all) => all.filter((e) => e.isFile()).map((e) => e.name)));
    const names = await folders.get(dir);
    return copyIn(dir, dirAbs, name, names.includes(name) ? names : [...names, name]).then(Boolean, () => true);
  }

  async _doTargetedSync(dirtySet, t0, clientId = null) {
    const existingFiles = this._knownFiles();

    const touchedBookDirs = new Set();
    const touchedBookMetaDirs = new Set();
    const touchedBookTextFiles = new Map();
    const touchedNoteFiles = new Set();
    const touchedMsDirs = new Set();
    const touchedMemPaths = new Set();
    const touchedLinkedNoteRels = new Set();
    const touchedOthers = new Map();
    const touchedShown = new Set();
    const touchedFolders = new Set();
    const touchedAgents = new Set();
    const touchedSummonFiles = new Set();
    let scanBooksMeta = false;
    let scanAllNotes = false;
    let scanAllManuscripts = false;
    let scanAllMemories = false;
    let scanAllLinkedNotes = false;
    const touchedNoteFolders = new Set();
    let scanAllAgents = false;
    let scanAllSummons = false;
    let touchedState = false;
    let needsFallbackFull = false;

    const dirtyPaths = new Set(dirtySet);
    const syncChanges = [];

    // Files that a sync program may have brought (no clientId).
    if (!clientId) {
      const { changes: found, merged } = await this._secondVersions(dirtyPaths);
      syncChanges.push(...found);
      for (const rel of merged) dirtyPaths.add(rel);
    }

    for (const rawRel of dirtyPaths) {
      const rel = toPosixRel(rawRel);
      if (rel === 'books:meta') {
        scanBooksMeta = true;
        continue;
      }
      if (isIgnoredWatchPath(rel)) continue;
      const other = toldOf(rel);
      if (other) touchedOthers.set(rel, other);
      const parts = rel.split('/');
      if (parts[0] === 'books') {
        if (parts.length === 1) {
          if (this._coldIndexing.active) {
            scanBooksMeta = true;
            continue;
          }
          needsFallbackFull = true;
          break;
        }
        const dirName = parts[1];
        if (parts.length === 2) {
          touchedBookDirs.add(dirName);
          touchedBookMetaDirs.add(dirName);
        } else if ((parts[2] === 'meta.json' || /^cover\./i.test(parts[2])) && parts.length === 3) {
          touchedBookMetaDirs.add(dirName);
        } else if (parts[2] === 'text') {
          if (parts.length === 3) {
            touchedBookDirs.add(dirName);
          } else if (parts.length === 4 && parts[3].toLowerCase().endsWith('.json')) {
            if (!touchedBookTextFiles.has(dirName)) touchedBookTextFiles.set(dirName, new Set());
            touchedBookTextFiles.get(dirName).add(parts[3]);
          }
        }
      } else if (parts[0] === 'notes') {
        if (parts.length === 1) { scanAllNotes = true; }
        else if (parts.length === 2 && parts[1].toLowerCase().endsWith('.jsonl')) {
          touchedNoteFiles.add(parts[1]);
        }
      } else if (parts[0] === 'manuscripts') {
        if (parts.length === 1) { scanAllManuscripts = true; }
        else touchedMsDirs.add(parts[1]);
      } else if (parts[0] === 'memory') {
        if (parts.length === 1) {
          scanAllMemories = true;
          scanAllLinkedNotes = true;
          scanAllAgents = true;
        } else if (MEMORY_DIRS.includes(`${parts[0]}/${parts[1]}`)) {
          if (parts.length === 2) { scanAllMemories = true; }
          else if (parts.length === 3 && parts[2].toLowerCase().endsWith('.md')) {
            touchedMemPaths.add(rel);
          }
        } else if (parts[1] === 'notes') {
          if (parts.length === 2) { scanAllLinkedNotes = true; }
          else {
            const ext = path.posix.extname(rel).toLowerCase();
            if (LINKED_NOTE_EXTS.has(ext)) {
              touchedLinkedNoteRels.add(rel.slice('memory/notes/'.length));
            } else if (SHOWN_RE.test(rel)) {
              touchedShown.add(rel);
            } else {
              touchedNoteFolders.add(rel);
              touchedFolders.add(rel);
            }
          }
        } else if (parts[1] === 'agents') {
          if (parts.length === 2) { scanAllAgents = true; }
          else if (AGENT_IDS.includes(parts[2])) touchedAgents.add(parts[2]);
        }
      } else if (parts[0] === 'summons') {
        if (parts.length === 1) { scanAllSummons = true; }
        else if (parts.length === 2 && !parts[1].startsWith('.') && parts[1].toLowerCase().endsWith('.json')) {
          touchedSummonFiles.add(parts[1]);
        }
      } else if (rel === 'state.json') {
        touchedState = true;
      }
    }

    if (needsFallbackFull) {
      return this._doFullStatSync(t0, [...syncChanges, ...(await this._newsBeside([...dirtyPaths].map(toPosixRel)))]);
    }

    const changes = [...syncChanges];
    // A canvas, a picture or another file that a note can show is in no table here, but one that is shown follows its file. Windows also tells of a file that was only
    // read: it is told of again only when it is another than the last time.
    for (const rel of touchedShown) {
      const { folder, news } = await this._newsOfShown(rel);
      if (folder) touchedNoteFolders.add(rel);
      changes.push(...news);
    }
    for (const rel of touchedFolders) changes.push(...(await this._newsOfFolder(rel)));
    changes.push(...(await this._newsOf(touchedOthers)));
    let filesScanned = 0;
    let filesUpdated = 0;
    let filesRemoved = 0;
    let booksMutated = false;

    if (scanBooksMeta) {
      const booksDir = path.join(this.archiveDir, 'books');
      const diskBookDirs = (await safeReadDir(booksDir))
        .filter((d) => d.isDirectory())
        .map((d) => d.name);
      const diskBookSet = new Set(diskBookDirs);

      if (this._coldIndexing.active && this._coldBookDirs) {
        for (const coldDir of [...this._coldBookDirs]) {
          if (!diskBookSet.has(coldDir)) {
            this._coldBookDirs.delete(coldDir);
          }
        }
      }

      for (const row of this.db.prepare('SELECT dir_name FROM works').all()) {
        if (!diskBookSet.has(row.dir_name)) {
          touchedBookDirs.add(row.dir_name);
        }
      }
      for (const { dir } of this._stmts.foldersOfBooks.all()) if (dir && !diskBookSet.has(dir)) touchedBookDirs.add(dir);

      const metaChecks = await mapConcurrent(diskBookDirs, STAT_CONCURRENCY, async (dirName) => {
        const metaRel = `books/${dirName}/meta.json`;
        const st = await safeStat(path.join(booksDir, dirName, 'meta.json'));
        return { dirName, metaRel, st };
      });
      filesScanned += metaChecks.length;
      for (const { dirName, metaRel, st } of metaChecks) {
        const prev = existingFiles.get(metaRel);
        // While the cold-index worker is indexing pre-existing books, do not let a `books:meta`
        // mutation (delete, patch, import, restore) pull every unindexed pre-existing book onto
        // the main thread. Sync only already-indexed books whose meta changed or brand-new books
        // that were not part of the initial cold set.
        if (this._coldIndexing.active && !prev && this._coldBookDirs && this._coldBookDirs.has(dirName)) {
          continue;
        }
        if (!st || !st.isFile() || !isSameStat(st, prev)) {
          touchedBookDirs.add(dirName);
          touchedBookMetaDirs.add(dirName);
          if (this._coldIndexing.active && this._coldBookDirs && st && st.isFile()) {
            this._coldBookDirs.add(dirName);
          }
        }
      }
    }

    const allBookDirs = new Set([...touchedBookDirs, ...touchedBookMetaDirs, ...touchedBookTextFiles.keys()]);
    for (const dirName of allBookDirs) {
      const onlyFiles = !touchedBookDirs.has(dirName) && !touchedBookMetaDirs.has(dirName)
        ? touchedBookTextFiles.get(dirName)
        : null;
      const stats = await this._syncSingleBook(dirName, this._rowsOfBook(dirName), {
        onlyTextFiles: onlyFiles,
        forceMeta: touchedBookMetaDirs.has(dirName),
      });
      filesScanned += stats.scanned;
      filesUpdated += stats.updated;
      filesRemoved += stats.removed;
      if (stats.updated > 0 || stats.removed > 0) booksMutated = true;
      changes.push(...stats.changes);
    }

    if (scanAllNotes) {
      const st = await this._syncAllNotesDir(existingFiles);
      filesScanned += st.scanned; filesUpdated += st.updated; filesRemoved += st.removed;
      changes.push(...st.changes);
    } else {
      for (const fileName of touchedNoteFiles) {
        const stats = await this._syncSingleNoteFile(fileName, existingFiles);
        filesScanned += stats.scanned; filesUpdated += stats.updated; filesRemoved += stats.removed;
        changes.push(...stats.changes);
      }
    }

    if (booksMutated) {
      this._reconcileAnnotationsIfNeeded();
    }

    if (scanAllManuscripts) {
      const st = await this._syncAllManuscriptsDir(existingFiles);
      filesScanned += st.scanned; filesUpdated += st.updated; filesRemoved += st.removed;
      changes.push(...st.changes);
    } else {
      for (const dirName of touchedMsDirs) {
        const stats = await this._syncSingleManuscript(dirName, existingFiles);
        filesScanned += stats.scanned; filesUpdated += stats.updated; filesRemoved += stats.removed;
        changes.push(...stats.changes);
      }
    }

    if (scanAllMemories) {
      const st = await this._syncAllMemoriesDir(existingFiles);
      filesScanned += st.scanned; filesUpdated += st.updated; filesRemoved += st.removed;
      changes.push(...st.changes);
    } else {
      const alone = await copiesLeftAlone(this.archiveDir, [...touchedMemPaths]);
      for (const relPath of entriesInOrder(new Set([...touchedMemPaths, ...alone]))) {
        const stats = await this._syncSingleMemoryFile(relPath, existingFiles);
        filesScanned += stats.scanned; filesUpdated += stats.updated; filesRemoved += stats.removed;
        changes.push(...stats.changes);
      }
    }
    if (scanAllMemories || touchedMemPaths.size > 0) changes.push(...this._settleEntryIds());

    // Of a folder that came, went or took another's place only its own notes are looked at.
    for (const rel of scanAllLinkedNotes ? [] : touchedNoteFolders) {
      const under = rel.slice('memory/notes/'.length);
      if (/(?:^|\/)\./.test(under)) continue;
      for (const { rel: inside } of await walkLinkedNoteFiles(path.join(this.archiveDir, ...rel.split('/')))) touchedLinkedNoteRels.add(`${under}/${inside}`);
      for (const [known, row] of this._rowsUnder(rel)) if (row.kind === 'linked_note') touchedLinkedNoteRels.add(known.slice('memory/notes/'.length));
    }
    if (scanAllLinkedNotes && !this._incoming) {
      const stats = await this._syncLinkedNotes(existingFiles, null);
      filesScanned += stats.scanned; filesUpdated += stats.updated; filesRemoved += stats.removed;
      changes.push(...stats.changes);
    } else if (touchedLinkedNoteRels.size > 0) {
      const alone = await copiesLeftAlone(path.join(this.archiveDir, 'memory', 'notes'), [...touchedLinkedNoteRels]);
      const stats = await this._syncLinkedNotes(existingFiles, [...new Set([...touchedLinkedNoteRels, ...alone])]);
      filesScanned += stats.scanned; filesUpdated += stats.updated; filesRemoved += stats.removed;
      changes.push(...stats.changes);
    }

    const agentsToSync = scanAllAgents ? AGENT_IDS : [...touchedAgents];
    for (const agentId of agentsToSync) {
      const stats = await this._syncSingleAgent(agentId, existingFiles);
      filesScanned += stats.scanned; filesUpdated += stats.updated; filesRemoved += stats.removed;
      changes.push(...stats.changes);
    }

    if (scanAllSummons) {
      const st = await this._syncAllSummonsDir(existingFiles);
      filesScanned += st.scanned; filesUpdated += st.updated; filesRemoved += st.removed;
      changes.push(...st.changes);
    } else {
      for (const fileName of touchedSummonFiles) {
        const stats = await this._syncSingleSummonFile(fileName, existingFiles);
        filesScanned += stats.scanned; filesUpdated += stats.updated; filesRemoved += stats.removed;
        changes.push(...stats.changes);
      }
    }

    if (touchedState) {
      const stats = await this._syncStateFile(existingFiles);
      filesScanned += stats.scanned; filesUpdated += stats.updated; filesRemoved += stats.removed;
      changes.push(...stats.changes);
    }

    if (this.closed || !this.db) return this._emptySyncResult(t0);
    const changed = changes.length > 0 || filesUpdated > 0 || filesRemoved > 0;
    const revision = changed ? this._bumpRevision() : this.getRevision();
    this._hasSyncedOnce = true;

    const result = {
      changed,
      revision,
      changes,
      ...(changed && this._whose()),
      filesScanned,
      filesUpdated,
      filesRemoved,
      ms: Math.round((performance.now() - t0) * 100) / 100,
    };
    if (changed) {
      this.emit('change', result);
    }
    return result;
  }

  async _syncAllNotesDir(existingFiles) {
    const notesBase = path.join(this.archiveDir, 'notes');
    const allNoteNames = (await safeReadDir(notesBase))
      .filter((d) => d.isFile() && d.name.toLowerCase().endsWith('.jsonl'))
      .map((d) => d.name);
    const siblings = buildSiblingLookup(allNoteNames);
    const diskNoteFiles = allNoteNames
      .filter((name) => !isSyncTempFile(name) && !detectCloudPlaceholder(name) && parseConflictFilename(name, siblings, { allowAmbiguous: true }) === null)
      .sort(naturalSort);
    const diskNoteSet = new Set(diskNoteFiles);
    const indexedNoteFiles = new Set();
    for (const [rel, row] of this._rowsUnder('notes')) {
      if (row.kind === 'notes') indexedNoteFiles.add(rel.slice('notes/'.length));
    }
    let scanned = 0; let updated = 0; let removed = 0;
    const changes = [];
    for (const fileName of new Set([...diskNoteFiles, ...indexedNoteFiles])) {
      if (!diskNoteSet.has(fileName)) {
        const st = this._deleteNoteFileFromDb(fileName);
        scanned += 1; removed += st.removed; changes.push(...st.changes);
      } else if (!isSameStat(await safeStat(path.join(notesBase, fileName)), existingFiles.get(`notes/${fileName}`))) {
        const st = await this._syncSingleNoteFile(fileName, existingFiles, siblings);
        scanned += st.scanned; updated += st.updated; removed += st.removed; changes.push(...st.changes);
      } else {
        scanned += 1;
      }
    }
    return { scanned, updated, removed, changes };
  }

  async _syncAllManuscriptsDir(existingFiles) {
    const msBase = path.join(this.archiveDir, 'manuscripts');
    const diskMsDirs = (await safeReadDir(msBase))
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
      .sort(naturalSort);
    const diskMsSet = new Set(diskMsDirs);
    const indexedMsDirs = new Set();
    for (const [rel, row] of this._rowsUnder('manuscripts')) {
      if (row.kind === 'ms_meta' || row.kind === 'ms_md') {
        const parts = rel.split('/');
        if (parts.length >= 2) indexedMsDirs.add(parts[1]);
      }
    }
    let scanned = 0; let updated = 0; let removed = 0;
    const changes = [];
    for (const dirName of indexedMsDirs) {
      if (!diskMsSet.has(dirName)) {
        const st = this._deleteManuscriptFromDb(dirName);
        scanned += 1; removed += st.removed; changes.push(...st.changes);
      }
    }
    for (const dirName of diskMsDirs) {
      const st = await this._syncSingleManuscript(dirName, existingFiles);
      scanned += st.scanned; updated += st.updated; removed += st.removed; changes.push(...st.changes);
    }
    this._draftsCounted();
    return { scanned, updated, removed, changes };
  }

  /** Every draft was read since its words are counted as the Studio counts them: one that did not change need not be read again. */
  _draftsCounted() {
    if (this.getMeta('drafts_counted') !== '1') this.setMeta('drafts_counted', '1');
  }

  async _syncAllMemoriesDir(existingFiles) {
    const diskMemRels = [];
    for (const memRelDir of MEMORY_DIRS) {
      const memDir = path.join(this.archiveDir, ...memRelDir.split('/'));
      const rawNames = (await safeReadDir(memDir))
        .filter((d) => d.isFile() && d.name.toLowerCase().endsWith('.md'))
        .map((d) => d.name);
      const copies = new Set();
      for (const name of rawNames) if (await copyOfEntry(memDir, name, rawNames)) copies.add(name);
      const entries = rawNames
        .filter((name) => !isSyncTempFile(name) && !detectCloudPlaceholder(name) && !copies.has(name))
        .map((name) => `${memRelDir}/${name}`);
      diskMemRels.push(...entriesInOrder(entries));
    }
    const diskMemSet = new Set(diskMemRels);
    const indexedMemRels = new Set();
    for (const memRelDir of MEMORY_DIRS) {
      for (const [rel, row] of this._rowsUnder(memRelDir)) if (row.kind === 'memory') indexedMemRels.add(rel);
    }
    let scanned = 0; let updated = 0; let removed = 0;
    const changes = [];
    for (const relPath of indexedMemRels) {
      if (!diskMemSet.has(relPath)) {
        const st = this._deleteMemoryFromDb(relPath);
        scanned += 1; removed += st.removed; changes.push(...st.changes);
      }
    }
    for (const relPath of diskMemRels) {
      const st = await this._syncSingleMemoryFile(relPath, existingFiles);
      scanned += st.scanned; updated += st.updated; removed += st.removed; changes.push(...st.changes);
    }
    return { scanned, updated, removed, changes };
  }

  async _syncAllSummonsDir(existingFiles) {
    const summonsBase = path.join(this.archiveDir, 'summons');
    const diskSummonFiles = (await safeReadDir(summonsBase))
      .filter((d) => d.isFile() && !d.name.startsWith('.') && d.name.toLowerCase().endsWith('.json'))
      .map((d) => d.name)
      .sort(naturalSort);
    const diskSummonSet = new Set(diskSummonFiles);
    const indexedSummonFiles = new Set();
    for (const [rel, row] of this._rowsUnder('summons')) {
      if (row.kind === 'summons') indexedSummonFiles.add(rel.slice('summons/'.length));
    }
    let scanned = 0; let updated = 0; let removed = 0;
    const changes = [];
    for (const fileName of indexedSummonFiles) {
      if (!diskSummonSet.has(fileName)) {
        const st = this._deleteSummonFromDb(fileName);
        scanned += 1; removed += st.removed; changes.push(...st.changes);
      }
    }
    for (const fileName of diskSummonFiles) {
      const st = await this._syncSingleSummonFile(fileName, existingFiles);
      scanned += st.scanned; updated += st.updated; removed += st.removed; changes.push(...st.changes);
    }
    return { scanned, updated, removed, changes };
  }

  /** What is new of a file that a note can show; `folder` when it is one of that name. */
  async _newsOfShown(rel) {
    const st = await safeStat(path.join(this.archiveDir, ...rel.split('/')));
    if (st?.isDirectory()) return { folder: true, news: [] };
    const now = st ? `${st.mtimeMs}:${st.size}` : null;
    if (this._told.get(rel) === now) return { news: [] };
    this._told.set(rel, now);
    this._foundBy.add(null); // every window redraws it
    return { news: [{ kind: 'note-file', action: st ? 'updated' : 'removed', id: '', relPath: rel.slice('memory/notes/'.length) }] };
  }

  /** A folder that came whole, among your notes: the system tells of it alone, and of nothing in it. What is in one that has a note already is told of by itself. */
  async _newsOfFolder(rel) {
    const st = await safeStat(path.join(this.archiveDir, ...rel.split('/')));
    if (!st?.isDirectory()) { this._told.delete(rel); return []; }
    const it = `folder ${st.ino}`; // another one of the same name is another
    if (this._told.get(rel) === it) return [];
    this._told.set(rel, it);
    if (this.db.prepare('SELECT 1 FROM files WHERE substr(rel_path, 1, ?) = ? LIMIT 1').get(rel.length + 1, `${rel}/`)) return [];
    this._foundBy.add(null);
    return [{ kind: 'note-file', action: 'updated', id: '', relPath: rel.slice('memory/notes/'.length) }];
  }

  /** What is new of those among these files that no table holds. */
  async _newsBeside(rels) {
    const news = await this._newsOf(rels.map((rel) => [rel, toldOf(rel)]).filter(([, other]) => other));
    for (const rel of rels) if (SHOWN_RE.test(rel)) news.push(...(await this._newsOfShown(rel)).news);
    return news;
  }

  /** What is new of the files no table holds: `touched` is path -> { kind, id }. */
  async _newsOf(touched) {
    const news = [];
    for (const [rel, { kind, id }] of touched) {
      const file = path.join(this.archiveDir, ...rel.split('/'));
      const st = await safeStat(file);
      // Of a folder only that it came or went: what changes in it is told of by itself.
      const now = st?.isDirectory() ? 'folder' : st ? stateOf(st.mtimeMs, st.size) : null;
      if (this._told.get(rel) === now) continue;
      this._told.set(rel, now);
      this._foundBy.add(takeWriter(file, now ?? undefined));
      if (rel.startsWith(SOURCES)) await notifySourceFileChanged(this.archiveDir, rel.slice(SOURCES.length)).catch(() => {});
      news.push({ kind, action: st ? 'updated' : 'removed', id, relPath: rel });
    }
    return news;
  }

  async _doFullStatSync(t0, news = []) {
    const existingFiles = new Map();
    for (const row of this._stmts.allFiles.all()) {
      existingFiles.set(row.rel_path, row);
    }

    const changes = [...news];
    let filesScanned = 0;
    let filesUpdated = 0;
    let filesRemoved = 0;
    let booksMutated = false;

    // 1. Books
    const booksBase = path.join(this.archiveDir, 'books');
    const diskBookDirs = (await safeReadDir(booksBase))
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
      .sort(naturalSort);
    const diskBookSet = new Set(diskBookDirs);

    const rowsByBook = new Map();
    for (const [rel, row] of existingFiles) {
      if (row.kind === 'book_meta' || row.kind === 'book_text' || row.kind === 'book_cover') {
        const parts = rel.split('/');
        if (parts.length < 2) continue;
        if (!rowsByBook.has(parts[1])) rowsByBook.set(parts[1], new Map());
        rowsByBook.get(parts[1]).set(rel, row);
      }
    }
    const removedBookDirs = [...rowsByBook.keys()].filter((d) => !diskBookSet.has(d));
    if (removedBookDirs.length > 0) {
      booksMutated = true;
      this._runTx(() => {
        for (const dirName of removedBookDirs) {
          const r = this._deleteBookFromDb(dirName);
          filesRemoved += r.removed;
          changes.push(...r.changes);
        }
      });
    }

    for (let i = 0; i < diskBookDirs.length; i++) {
      if (this.closed || !this.db) return this._emptySyncResult(t0);
      const dirName = diskBookDirs[i];
      const prep = await this._prepareBookChanges(dirName, rowsByBook.get(dirName) || new Map());
      if (this.closed || !this.db) return this._emptySyncResult(t0);
      filesScanned += prep.scanned;
      if (prep.hasChanges) {
        booksMutated = true;
        const applied = await this._applyPreparedBookSliced(prep);
        if (this.closed || !this.db) return this._emptySyncResult(t0);
        filesUpdated += applied.updated;
        filesRemoved += applied.removed;
        changes.push(...applied.changes);
      }
      await yieldEventLoop();
    }

    // 2. Notes (notes/*.jsonl)
    const notesBase = path.join(this.archiveDir, 'notes');
    const diskNoteFiles = (await safeReadDir(notesBase))
      .filter((d) => d.isFile() && d.name.toLowerCase().endsWith('.jsonl'))
      .map((d) => d.name)
      .sort(naturalSort);
    const diskNoteSet = new Set(diskNoteFiles);
    const indexedNoteFiles = new Set();
    for (const [rel, row] of existingFiles) {
      if (row.kind === 'notes') indexedNoteFiles.add(rel.slice('notes/'.length));
    }
    const siblings = buildSiblingLookup(diskNoteFiles);
    const allNoteFiles = new Set([...diskNoteFiles, ...indexedNoteFiles]);
    for (const fileName of allNoteFiles) {
      if (!diskNoteSet.has(fileName)) {
        const st = this._deleteNoteFileFromDb(fileName);
        filesScanned += 1;
        filesRemoved += st.removed;
        changes.push(...st.changes);
      } else if (!isSameStat(await safeStat(path.join(notesBase, fileName)), existingFiles.get(`notes/${fileName}`))) {
        const st = await this._syncSingleNoteFile(fileName, existingFiles, siblings);
        filesScanned += st.scanned;
        filesUpdated += st.updated;
        filesRemoved += st.removed;
        changes.push(...st.changes);
      } else {
        filesScanned += 1;
      }
    }

    if (booksMutated) {
      this._reconcileAnnotationsIfNeeded();
    }

    // 3. Manuscripts
    const msBase = path.join(this.archiveDir, 'manuscripts');
    const diskMsDirs = (await safeReadDir(msBase))
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
      .sort(naturalSort);
    const diskMsSet = new Set(diskMsDirs);
    const indexedMsDirs = new Set();
    for (const [rel, row] of existingFiles) {
      if (row.kind === 'ms_meta' || row.kind === 'ms_md') {
        const parts = rel.split('/');
        if (parts.length >= 2) indexedMsDirs.add(parts[1]);
      }
    }
    const removedMsDirs = [...indexedMsDirs].filter((d) => !diskMsSet.has(d));
    for (const dirName of removedMsDirs) {
      const st = this._deleteManuscriptFromDb(dirName);
      filesScanned += 1;
      filesRemoved += st.removed;
      changes.push(...st.changes);
    }
    for (const dirName of diskMsDirs) {
      const st = await this._syncSingleManuscript(dirName, existingFiles);
      filesScanned += st.scanned;
      filesUpdated += st.updated;
      filesRemoved += st.removed;
      changes.push(...st.changes);
    }
    this._draftsCounted();

    // 4. Human memories (memory/yours/*.md and legacy memory/her/*.md)
    const diskMemRels = [];
    for (const memRelDir of MEMORY_DIRS) {
      const memDir = path.join(this.archiveDir, ...memRelDir.split('/'));
      const entries = (await safeReadDir(memDir))
        .filter((d) => d.isFile() && d.name.toLowerCase().endsWith('.md'))
        .map((d) => `${memRelDir}/${d.name}`);
      diskMemRels.push(...entriesInOrder(entries));
    }
    const diskMemSet = new Set(diskMemRels);
    const indexedMemRels = new Set();
    for (const [rel, row] of existingFiles) {
      if (row.kind === 'memory') indexedMemRels.add(rel);
    }
    for (const relPath of indexedMemRels) {
      if (!diskMemSet.has(relPath)) {
        const st = this._deleteMemoryFromDb(relPath);
        filesScanned += 1;
        filesRemoved += st.removed;
        changes.push(...st.changes);
      }
    }
    for (const relPath of diskMemRels) {
      const st = await this._syncSingleMemoryFile(relPath, existingFiles);
      filesScanned += st.scanned;
      filesUpdated += st.updated;
      filesRemoved += st.removed;
      changes.push(...st.changes);
    }
    changes.push(...this._settleEntryIds());

    // 4b. Linked notes (memory/notes/**) — while an import owns memory/notes/, the background worker indexes them.
    if (!this._incoming) {
      const lnSt = await this._syncLinkedNotes(existingFiles, null);
      filesScanned += lnSt.scanned;
      filesUpdated += lnSt.updated;
      filesRemoved += lnSt.removed;
      changes.push(...lnSt.changes);
    }

    // 5. Agent memory
    for (const agentId of AGENT_IDS) {
      const st = await this._syncSingleAgent(agentId, existingFiles);
      filesScanned += st.scanned;
      filesUpdated += st.updated;
      filesRemoved += st.removed;
      changes.push(...st.changes);
    }

    // 6. Summons
    const summonsBase = path.join(this.archiveDir, 'summons');
    const diskSummonFiles = (await safeReadDir(summonsBase))
      .filter((d) => d.isFile() && !d.name.startsWith('.') && d.name.toLowerCase().endsWith('.json'))
      .map((d) => d.name)
      .sort(naturalSort);
    const diskSummonSet = new Set(diskSummonFiles);
    const indexedSummonFiles = new Set();
    for (const [rel, row] of existingFiles) {
      if (row.kind === 'summons') indexedSummonFiles.add(rel.slice('summons/'.length));
    }
    for (const fileName of indexedSummonFiles) {
      if (!diskSummonSet.has(fileName)) {
        const st = this._deleteSummonFromDb(fileName);
        filesScanned += 1;
        filesRemoved += st.removed;
        changes.push(...st.changes);
      }
    }
    for (const fileName of diskSummonFiles) {
      const st = await this._syncSingleSummonFile(fileName, existingFiles);
      filesScanned += st.scanned;
      filesUpdated += st.updated;
      filesRemoved += st.removed;
      changes.push(...st.changes);
    }

    // 7. State
    const stateSt = await this._syncStateFile(existingFiles);
    filesScanned += stateSt.scanned;
    filesUpdated += stateSt.updated;
    filesRemoved += stateSt.removed;
    changes.push(...stateSt.changes);

    if (this.closed || !this.db) return this._emptySyncResult(t0);
    const changed = changes.length > 0 || filesUpdated > 0 || filesRemoved > 0;
    const revision = changed ? this._bumpRevision() : this.getRevision();
    this._hasSyncedOnce = true;

    const result = {
      changed,
      revision,
      changes,
      ...(changed && this._whose()),
      filesScanned,
      filesUpdated,
      filesRemoved,
      ms: Math.round((performance.now() - t0) * 100) / 100,
    };
    if (changed) {
      this.emit('change', result);
    }
    return result;
  }

  _emptySyncResult(t0) {
    return {
      changed: false,
      revision: 0,
      changes: [],
      filesScanned: 0,
      filesUpdated: 0,
      filesRemoved: 0,
      ms: Math.round((performance.now() - t0) * 100) / 100,
    };
  }

  _runTx(fn) {
    if (this.closed || !this.db) return null;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const res = fn();
      this.db.exec('COMMIT');
      return res;
    } catch (err) {
      try { if (this.db) this.db.exec('ROLLBACK'); } catch {}
      throw err;
    }
  }

  /** Each file a scan writes down passes here: `now` is how it found it, null when it is gone. */
  _found(rel, now) {
    const row = this._gone.has(rel) ? null : this._stmts.fileByPath.get(rel);
    const was = row ? stateOf(row.mtime_ms, row.size) : this._gone.get(rel) ?? null;
    if (now === null) {
      if (was) this._gone.set(rel, was);
      return;
    }
    this._gone.delete(rel);
    if (now !== was) this._foundBy.add(takeWriter(path.join(this.archiveDir, rel), now));
  }

  /** The window's name a change may bear: that of the one window everything in it was written for. */
  _whose() {
    for (const rel of this._gone.keys()) this._foundBy.add(takeWriter(path.join(this.archiveDir, rel)));
    const [clientId] = this._foundBy;
    return this._foundBy.size === 1 && clientId ? { clientId } : {};
  }

  _deleteBookFromDb(dirName) {
    const changes = [];
    let removed = 0;
    const existingWork = this._stmts.getWorkByDir.get(dirName);
    const existingTexts = this._stmts.listTextsForDir.all(dirName);

    for (const t of existingTexts) {
      this._stmts.deleteSearchByKey.run(`text-file:${dirName}/${t.file_name}`);
      changes.push({ kind: 'text', action: 'removed', id: t.id, workId: existingWork?.id || dirName });
      removed++;
    }
    this._stmts.deleteTextsByDir.run(dirName);
    this._stmts.deleteGraphTermsByDir.run(dirName);
    this._stmts.deleteTargetRefsByDir.run(dirName);
    this._stmts.deleteBookHeadingsByDir.run(dirName);

    if (existingWork) {
      this._stmts.deleteSearchByKey.run(`work-dir:${dirName}`);
      this._stmts.deleteWorkByDir.run(dirName);
      changes.push({ kind: 'work', action: 'removed', id: existingWork.id, workId: existingWork.id });
      removed++;
    }

    const bookPrefix = `books/${dirName}/`;
    this._stmts.deleteFilesByPrefix.run(bookPrefix);
    return { removed, changes };
  }

  _deleteNoteFileFromDb(fileName) {
    const rel = `notes/${fileName}`;
    const changes = [];
    this._runTx(() => {
      const oldRows = this._stmts.selectAnnotationsByFile.all(fileName);
      for (const r of oldRows) {
        this._stmts.deleteSearchByKey.run(`note-row:${fileName}:${r.seq}`);
        changes.push({ kind: 'annotation', action: 'removed', id: r.id, workId: path.basename(fileName, '.jsonl') });
      }
      this._stmts.deleteAnnotationsByFile.run(fileName);
      this._stmts.deleteFile.run(rel);
    });
    return { removed: 1, changes };
  }

  _deleteManuscriptFromDb(dirName) {
    const changes = [];
    const chPrefix = `ms-ch:${dirName}:`;
    const planPrefix = `ms-plan:${dirName}:`;
    const filePrefix = `manuscripts/${dirName}/`;
    this._runTx(() => {
      const oldMs = this._stmts.getManuscriptByDir.get(dirName);
      this._stmts.deleteSearchByPrefix.run(chPrefix, chPrefix);
      this._stmts.deleteSearchByPrefix.run(planPrefix, planPrefix);
      this._stmts.deleteSearchByKey.run(`ms-dir:${dirName}`);
      if (oldMs) {
        changes.push({ kind: 'manuscript', action: 'removed', id: oldMs.id });
      }
      this._stmts.deleteMsChaptersByDir.run(dirName);
      this._stmts.deleteManuscriptByDir.run(dirName);
      this._stmts.deleteFilesByPrefix.run(filePrefix);
    });
    return { removed: 1, changes };
  }

  _deleteMemoryFromDb(relPath) {
    const changes = [];
    this._runTx(() => {
      const oldMem = this._stmts.getMemoryByRel.get(relPath);
      if (oldMem) {
        this._stmts.deleteSearchByKey.run(`mem-file:${relPath}`);
        this._stmts.deleteMemoryByRel.run(relPath);
        changes.push({ kind: 'memory', action: 'removed', id: oldMem.id });
      }
      this._stmts.deleteFile.run(relPath);
    });
    return { removed: 1, changes };
  }

  _deleteSummonFromDb(fileName) {
    const rel = `summons/${fileName}`;
    const changes = [];
    this._runTx(() => {
      const oldS = this._stmts.getSummonByFile.get(fileName);
      if (oldS) {
        this._stmts.deleteSearchByKey.run(`summon-file:${fileName}`);
        this._stmts.deleteSummonByFile.run(fileName);
        changes.push({ kind: 'summons', action: 'removed', id: oldS.id });
      }
      this._stmts.deleteFile.run(rel);
    });
    return { removed: 1, changes };
  }

  async _prepareBookChanges(dirName, existingFiles, opts = {}) {
    const bookDir = path.join(this.archiveDir, 'books', dirName);
    const metaRel = `books/${dirName}/meta.json`;
    const metaPath = path.join(bookDir, 'meta.json');
    const metaStat = await safeStat(metaPath, this.archiveDir, metaRel);
    let scanned = 1;
    if (this.closed || !this._stmts) {
      return { dirName, deleted: false, hasChanges: false, scanned };
    }
    if (metaStat === UNREADABLE) {
      return { dirName, deleted: false, hasChanges: false, scanned };
    }

    if (!metaStat || !metaStat.isFile()) {
      const hadWork = existingFiles.has(metaRel) || Boolean(this._stmts.getWorkByDir.get(dirName));
      return { dirName, deleted: hadWork, hasChanges: hadWork, scanned };
    }

    const metaRow = existingFiles.get(metaRel);
    const metaChanged = opts.forceMeta || !isSameStat(metaStat, metaRow);

    let rawMeta = null;
    let metaContentChanged = metaChanged;
    if (metaChanged) {
      rawMeta = await safeReadJson(metaPath, this.archiveDir, metaRel);
      if (this.closed || !this._stmts || rawMeta === UNREADABLE) {
        return { dirName, deleted: false, hasChanges: false, scanned };
      }
      if (!rawMeta || typeof rawMeta !== 'object' || Array.isArray(rawMeta)) {
        // Half-written meta.json during sync: keep the existing indexed book instead of wiping it.
        if (metaStat.size > 0 && this._stmts.getWorkByDir.get(dirName)) {
          return { dirName, deleted: false, hasChanges: false, scanned };
        }
        const hadWork = Boolean(this._stmts.getWorkByDir.get(dirName));
        return { dirName, deleted: hadWork, hasChanges: hadWork, scanned };
      }
      // If resuming an interrupted cold index where works row already holds identical meta.json,
      // do not force re-reading chapters that were already committed to `files`.
      const wRow = this._stmts.getWorkByDir.get(dirName);
      if (wRow && !opts.forceMeta && wRow.raw_meta_json === JSON.stringify(rawMeta)) {
        metaContentChanged = false;
      }
    } else {
      const wRow = this._stmts.getWorkByDir.get(dirName);
      if (!wRow) {
        rawMeta = await safeReadJson(metaPath, this.archiveDir, metaRel);
        if (this.closed || !this._stmts || rawMeta === UNREADABLE) {
          return { dirName, deleted: false, hasChanges: false, scanned };
        }
        if (!rawMeta || typeof rawMeta !== 'object' || Array.isArray(rawMeta)) {
          return { dirName, deleted: false, hasChanges: false, scanned };
        }
        metaContentChanged = true;
      } else {
        rawMeta = parseCachedJson(wRow.raw_meta_json);
      }
    }

    const textDir = path.join(bookDir, 'text');
    let textFilesToCheck;
    let allDiskTextFiles = null;

    if (opts.onlyTextFiles && !metaContentChanged) {
      const rawDiskNames = (await safeReadDir(textDir))
        .filter((d) => d.isFile() && d.name.toLowerCase().endsWith('.json'))
        .map((d) => d.name);
      textFilesToCheck = [...opts.onlyTextFiles]
        .filter((name) => !isSyncTempFile(name) && !detectCloudPlaceholder(name) && parseConflictFilename(name, rawDiskNames, { allowAmbiguous: true }) === null)
        .sort(naturalSort);
    } else {
      const rawDiskNames = (await safeReadDir(textDir))
        .filter((d) => d.isFile() && d.name.toLowerCase().endsWith('.json'))
        .map((d) => d.name);
      allDiskTextFiles = rawDiskNames
        .filter((name) => !isSyncTempFile(name) && !detectCloudPlaceholder(name) && parseConflictFilename(name, rawDiskNames, { allowAmbiguous: true }) === null)
        .sort(naturalSort);
      textFilesToCheck = allDiskTextFiles;
    }

    const textStats = await mapConcurrent(textFilesToCheck, STAT_CONCURRENCY, async (fileName) => {
      const rel = `books/${dirName}/text/${fileName}`;
      const st = await safeStat(path.join(textDir, fileName), this.archiveDir, rel);
      return { fileName, rel, st };
    });
    scanned += textStats.length;

    const changedTexts = [];
    const removedTextFiles = [];

    for (const { fileName, rel, st } of textStats) {
      if (st === UNREADABLE) continue;
      if (!st || !st.isFile()) {
        if (existingFiles.has(rel)) removedTextFiles.push({ fileName, rel });
        continue;
      }
      const prevRow = existingFiles.get(rel);
      if (metaContentChanged || !isSameStat(st, prevRow)) {
        changedTexts.push({ fileName, rel, st });
      }
    }

    if (allDiskTextFiles !== null) {
      const diskSet = new Set(allDiskTextFiles);
      const prefix = `books/${dirName}/text/`;
      for (const rel of existingFiles.keys()) {
        if (rel.startsWith(prefix)) {
          const fn = rel.slice(prefix.length);
          if (!fn.includes('/') && !diskSet.has(fn)) {
            removedTextFiles.push({ fileName: fn, rel });
          }
        }
      }
    }

    const existingWorkRow = this._stmts.getWorkByDir.get(dirName);
    const prevWorkObj = existingWorkRow ? parseCachedJson(existingWorkRow.meta_json) : null;
    const coverFile = coverFileOfMeta(rawMeta);
    const coverRel = coverFile ? `books/${dirName}/${coverFile}` : null;
    const staleCoverRels = [];
    const coverPrefix = `books/${dirName}/`;
    for (const [rel, row] of existingFiles) {
      if (row?.kind === 'book_cover' && rel.startsWith(coverPrefix) && rel !== coverRel) {
        staleCoverRels.push(rel);
      }
    }
    let coverStat = null;
    let coverChanged = staleCoverRels.length > 0;
    let coverInfo = null;
    if (coverRel) {
      coverStat = await safeStat(path.join(bookDir, coverFile), this.archiveDir, coverRel);
      scanned += 1;
      const prevCoverRow = existingFiles.get(coverRel);
      const hasFile = Boolean(coverStat && coverStat !== UNREADABLE && coverStat.isFile());
      const statMismatch = coverStat !== UNREADABLE && (hasFile ? !isSameStat(coverStat, prevCoverRow) : Boolean(prevCoverRow));
      const missingCached = !prevWorkObj || (hasFile ? !prevCoverRow : prevWorkObj.coverEdgeColor !== null);
      if (statMismatch || missingCached) {
        coverChanged = true;
        coverInfo = await inspectCoverOnDisk(bookDir, rawMeta.cover);
      } else if (prevWorkObj) {
        coverInfo = {
          relFile: coverFile,
          missing: !hasFile,
          stat: hasFile ? coverStat : null,
          hash: prevWorkObj.cover?.hash || null,
          decoded: prevWorkObj.coverEdgeColor !== undefined,
          edgeColor: prevWorkObj.coverEdgeColor ?? null,
        };
      }
    } else if (prevWorkObj && !prevWorkObj.arrivalSpineColor) {
      coverChanged = true;
    }

    const hasChanges = metaChanged || coverChanged || changedTexts.length > 0 || removedTextFiles.length > 0;
    if (!hasChanges) {
      return { dirName, deleted: false, hasChanges: false, scanned };
    }

    const parsedTexts = (await mapConcurrent(changedTexts, 24, async ({ fileName, rel, st }) => {
      const ch = await safeReadJson(path.join(textDir, fileName), this.archiveDir, rel);
      if (ch === UNREADABLE) return null;
      return { fileName, rel, st, ch };
    })).filter(Boolean);

    return {
      dirName,
      deleted: false,
      hasChanges: true,
      scanned,
      metaRel,
      metaStat,
      metaChanged,
      coverRel,
      coverStat,
      coverChanged,
      coverInfo,
      staleCoverRels,
      rawMeta,
      allDiskTextFiles,
      parsedTexts,
      removedTextFiles,
    };
  }

  /**
   * Apply a prepared book in small <= 6-chapter / <= 12 ms SQLite micro-transactions,
   * yielding to the event loop between slices so no single tick holds the server > 50 ms
   * and an interrupted index resumes without redoing committed chapters.
   */
  async _applyPreparedBookSliced(prep) {
    if (this.closed || !this.db) return { updated: 0, removed: 0, changes: [] };
    if (prep.deleted) {
      const r = this._runTx(() => this._deleteBookFromDb(prep.dirName));
      return r ? { updated: 0, removed: r.removed, changes: r.changes } : { updated: 0, removed: 0, changes: [] };
    }

    const { dirName, metaRel, metaStat, metaChanged, coverRel, coverStat, coverChanged, coverInfo, staleCoverRels, rawMeta, allDiskTextFiles, parsedTexts, removedTextFiles } = prep;
    const workId = typeof rawMeta.id === 'string' && rawMeta.id ? rawMeta.id : dirName;
    const changes = [];
    let updated = 0;
    let removed = 0;
    const existingWork = this._stmts.getWorkByDir.get(dirName);

    // Build chapter sequence map
    const seqByFile = new Map();
    if (allDiskTextFiles) {
      for (let i = 0; i < allDiskTextFiles.length; i++) seqByFile.set(allDiskTextFiles[i], i);
    } else {
      const existing = this._stmts.listTextsForDir.all(dirName).map((r) => r.file_name);
      const merged = [...new Set([...existing, ...parsedTexts.map((p) => p.fileName)])].sort(naturalSort);
      for (let i = 0; i < merged.length; i++) seqByFile.set(merged[i], i);
    }

    // Initial micro-transaction: remove deleted chapter files and seed initial works row (without
    // marking meta.json complete in `files` yet so an interrupted run finishes remaining chapters).
    if (removedTextFiles.length > 0 || !existingWork) {
      this._runTx(() => {
        for (const { fileName, rel } of removedTextFiles) {
          const prevText = this._stmts.getTextByDirFile.get(dirName, fileName);
          if (prevText) {
            this._stmts.deleteSearchByKey.run(`text-file:${dirName}/${fileName}`);
            this._stmts.deleteTargetRefsByDirFile.run(dirName, fileName);
            this._stmts.deleteTextByDirFile.run(dirName, fileName);
            this._stmts.deleteGraphTermsByDirFile.run(dirName, fileName);
            changes.push({ kind: 'text', action: 'removed', id: prevText.id, workId });
          }
          this._stmts.deleteFile.run(rel);
          removed++;
        }
        if (!existingWork) {
          const seedWork = normalizeWorkRecord(dirName, rawMeta, 0, coverInfo);
          this._stmts.upsertWork.run(
            sqlStr(dirName),
            sqlStr(seedWork.id),
            sqlStr(seedWork.title),
            sqlStr(seedWork.short),
            sqlStr(seedWork.author),
            sqlStr(seedWork.authorSort),
            sqlNullableInt(seedWork.year),
            sqlStr(seedWork.yearLabel),
            sqlStr(seedWork.acquired),
            sqlStr(seedWork.status),
            sqlInt(0),
            JSON.stringify(seedWork),
            JSON.stringify(rawMeta)
          );
        }
      });
      await yieldEventLoop();
    }

    const shown = displayBook(rawMeta);
    const workShort = (typeof shown.short === 'string' && shown.short) || computeShortTitle(shown.title || dirName);
    const workYearLabel = typeof rawMeta.yearLabel === 'string' && rawMeta.yearLabel.trim()
      ? rawMeta.yearLabel.trim()
      : (typeof rawMeta.year === 'number' && Number.isFinite(rawMeta.year)
        ? (rawMeta.year < 0 ? `${-rawMeta.year} BC` : String(rawMeta.year))
        : '');

    // Commit chapters in small time- and count-bounded micro-transactions
    let idxPos = 0;
    while (idxPos < parsedTexts.length) {
      if (this.closed || !this.db) return { updated, removed, changes };
      const sliceStart = performance.now();
      this._runTx(() => {
        let count = 0;
        while (idxPos < parsedTexts.length && count < CHAPTER_TX_SLICE) {
          const { fileName, rel, st, ch } = parsedTexts[idxPos++];
          count++;
          if (!ch || typeof ch !== 'object' || Array.isArray(ch)) {
            // Half-written chapter JSON during sync: keep previous indexed chapter until complete.
            if (st && st.size > 0) {
              continue;
            }
            const prevText = this._stmts.getTextByDirFile.get(dirName, fileName);
            if (prevText) {
              this._stmts.deleteSearchByKey.run(`text-file:${dirName}/${fileName}`);
              this._stmts.deleteTargetRefsByDirFile.run(dirName, fileName);
              this._stmts.deleteTextByDirFile.run(dirName, fileName);
              changes.push({ kind: 'text', action: 'removed', id: prevText.id, workId });
            }
            this._stmts.upsertFile.run(rel, 'book_text', sqlStr(workId), sqlReal(st.mtimeMs), sqlInt(st.size));
            continue;
          }

          const prevText = this._stmts.getTextByDirFile.get(dirName, fileName);
          const seq = seqByFile.has(fileName) ? seqByFile.get(fileName) : 0;
          const rec = normalizeTextRecord(rawMeta, dirName, fileName, seq, ch);

          this._stmts.upsertText.run(
            sqlStr(rec.dirName),
            sqlStr(rec.fileName),
            sqlStr(rec.id),
            sqlStr(rec.workId),
            sqlInt(rec.seq),
            sqlInt(rec.n),
            sqlStr(rec.title),
            sqlStr(rec.label),
            sqlStr(rec.short),
            sqlStr(rec.form),
            sqlStr(rec.author),
            sqlNullableStr(rec.translator),
            JSON.stringify(rec.source),
            sqlInt(rec.words),
            sqlInt(rec.chars),
            sqlInt(rec.blockCount),
            sqlInt(rec.paragraphs),
            sqlInt(rec.speeches),
            sqlInt(rec.stanzas),
            sqlInt(rec.lines),
            JSON.stringify(rec.extra || {})
          );

          this._stmts.deleteTargetRefsByDirFile.run(dirName, fileName);
          for (const ref of rec.customRefs) {
            this._stmts.upsertTargetRef.run(
              sqlStr(dirName),
              sqlStr(fileName),
              sqlStr(ref.targetId),
              sqlStr(rec.workId),
              sqlStr(rec.id),
              sqlStr(ref.targetType)
            );
          }

          const plainText = extractPlainBlocksText(rec.blocks, rec.footnotes);
          this._stmts.upsertSearch.run(
            `text-file:${dirName}/${fileName}`,
            'book',
            sqlStr(rec.id),
            sqlStr(rec.workId),
            sqlStr(rec.id),
            null,
            sqlStr(rec.author),
            sqlStr(`${workShort} · ${rec.short}`),
            sqlStr(rec.title),
            sqlStr(workYearLabel),
            sqlStr(plainText)
          );

          // Extract chapter terms while blocks are already parsed in memory so building the graph
          // never has to re-read and re-parse every chapter JSON file from disk.
          const terms = extractChapterTerms(rec.blocks, rec.id);
          this._stmts.upsertGraphTerms.run(
            sqlStr(rec.id),
            sqlStr(rec.workId),
            sqlStr(rec.dirName),
            sqlStr(rec.fileName),
            sqlReal(st.mtimeMs),
            sqlInt(st.size),
            JSON.stringify(terms)
          );

          this._stmts.upsertFile.run(rel, 'book_text', sqlStr(workId), sqlReal(st.mtimeMs), sqlInt(st.size));
          changes.push({
            kind: 'text',
            action: prevText ? 'updated' : 'added',
            id: rec.id,
            workId,
            textId: rec.id,
          });
          updated++;

          if (performance.now() - sliceStart >= MAX_SYNC_SLICE_MS) break;
        }
      });
      await yieldEventLoop();
    }

    if (this.closed || !this.db) return { updated, removed, changes };

    // Final micro-transaction: fix seq order, recompute work total_words, upsert final work + passages + meta.json file entry
    this._runTx(() => {
      if (parsedTexts.length > 0 || removedTextFiles.length > 0) {
        const currentTexts = this._stmts.listTextsForDir.all(dirName);
        currentTexts.sort((a, b) => naturalSort(a.file_name, b.file_name));
        for (let i = 0; i < currentTexts.length; i++) {
          if (currentTexts[i].seq !== i) {
            this._stmts.updateTextSeq.run(i, currentTexts[i].dir_name, currentTexts[i].file_name);
          }
        }
      }

      const sumRow = this._stmts.sumWorkWordsByDir.get(dirName);
      const totalWords = sumRow ? Number(sumRow.total) || 0 : 0;
      const cleanWorkObj = normalizeWorkRecord(dirName, rawMeta, totalWords, coverInfo);

      // Recompute discovered chapter headings cache for books whose stored contents are only page ranges or one entry.
      const dirTextRows = this._stmts.listTextMetaForDir.all(dirName);
      if (needsHeadingDetection(cleanWorkObj, dirTextRows)) {
        const parsedByFile = new Map(parsedTexts.filter((x) => x.ch && !Array.isArray(x.ch)).map((x) => [x.fileName, x.ch]));
        const headingChapters = dirTextRows.map((tr) => {
          const cached = parsedByFile.get(tr.file_name);
          const blocks = Array.isArray(cached?.blocks)
            ? cached.blocks
            : this._readChapterBlocksSync(tr.id, dirName, tr.file_name).blocks;
          return { id: tr.id, title: tr.title, short: tr.short, label: tr.label, blocks };
        });
        const foundHeadings = detectBookHeadings({ work: cleanWorkObj, chapters: headingChapters });
        if (foundHeadings.length > 0) {
          this._stmts.upsertBookHeadings.run(sqlStr(dirName), sqlStr(cleanWorkObj.id), JSON.stringify(foundHeadings));
        } else {
          this._stmts.deleteBookHeadingsByDir.run(dirName);
        }
      } else {
        this._stmts.deleteBookHeadingsByDir.run(dirName);
      }

      this._stmts.upsertWork.run(
        sqlStr(dirName),
        sqlStr(cleanWorkObj.id),
        sqlStr(cleanWorkObj.title),
        sqlStr(cleanWorkObj.short),
        sqlStr(cleanWorkObj.author),
        sqlStr(cleanWorkObj.authorSort),
        sqlNullableInt(cleanWorkObj.year),
        sqlStr(cleanWorkObj.yearLabel),
        sqlStr(cleanWorkObj.acquired),
        sqlStr(cleanWorkObj.status),
        sqlInt(totalWords),
        JSON.stringify(cleanWorkObj),
        JSON.stringify(rawMeta)
      );

      this._stmts.deleteTargetRefsByDirFile.run(dirName, 'meta.json');
      for (const p of cleanWorkObj.passages || []) {
        if (p && typeof p.id === 'string' && p.id) {
          this._stmts.upsertTargetRef.run(
            sqlStr(dirName),
            'meta.json',
            sqlStr(p.id),
            sqlStr(cleanWorkObj.id),
            null,
            'passage'
          );
        }
      }

      const workContentParts = [];
      if (cleanWorkObj.note) workContentParts.push(safeToString(cleanWorkObj.note));
      if (cleanWorkObj.subjects?.length) {
        workContentParts.push(cleanWorkObj.subjects.map((x) => safeToString(x)).filter(Boolean).join(' '));
      }
      for (const p of cleanWorkObj.passages || []) {
        if (p && p.text) workContentParts.push(safeToString(p.text));
      }
      this._stmts.upsertSearch.run(
        `work-dir:${dirName}`,
        'book',
        sqlStr(cleanWorkObj.id),
        sqlStr(cleanWorkObj.id),
        null,
        null,
        sqlStr(cleanWorkObj.author),
        sqlStr(shown.title || cleanWorkObj.title),
        sqlStr(workShort),
        sqlStr(cleanWorkObj.yearLabel),
        sqlStr(workContentParts.join('\n\n'))
      );

      if (staleCoverRels?.length) {
        for (const oldRel of staleCoverRels) this._stmts.deleteFile.run(oldRel);
      }
      if (coverChanged && coverRel) {
        if (coverStat && coverStat !== UNREADABLE && coverStat.isFile()) {
          this._stmts.upsertFile.run(coverRel, 'book_cover', sqlStr(workId), sqlReal(coverStat.mtimeMs), sqlInt(coverStat.size));
        } else {
          this._stmts.deleteFile.run(coverRel);
        }
      }
      if (metaChanged) {
        this._stmts.upsertFile.run(metaRel, 'book_meta', sqlStr(workId), sqlReal(metaStat.mtimeMs), sqlInt(metaStat.size));
      }
      if (metaChanged || coverChanged) {
        changes.push({
          kind: 'work',
          action: existingWork ? 'updated' : 'added',
          id: cleanWorkObj.id,
          workId: cleanWorkObj.id,
        });
        updated++;
      }
    });

    return { updated, removed, changes };
  }

  async _syncSingleBook(dirName, existingFiles, opts = {}) {
    const prep = await this._prepareBookChanges(dirName, existingFiles, opts);
    if (this.closed || !this.db || !prep.hasChanges) {
      return { scanned: prep.scanned, updated: 0, removed: 0, changes: [] };
    }
    // Written before the book is, so that marks still find their chapters if the app closes between the two.
    if (!this.getMeta('marks_due')) this.setMeta('marks_due', '1');
    const applied = await this._applyPreparedBookSliced(prep);
    return { scanned: prep.scanned, ...applied };
  }

  _resolveAnnotationRow(a, fileWorkId) {
    const rawTarget = a.target ?? a.block ?? a.textId ?? fileWorkId;
    const target = typeof rawTarget === 'string' ? rawTarget : safeToString(rawTarget, fileWorkId);
    let textId = typeof a.textId === 'string' && a.textId ? a.textId : null;
    let targetType = typeof a.targetType === 'string' && a.targetType ? a.targetType : null;
    let workId = typeof a.workId === 'string' && a.workId ? a.workId : null;

    // 1. Exact lookup in custom target_refs (passages, custom block IDs, custom footnote IDs)
    const customRef = this._stmts.findTargetRef.get(target);
    if (customRef) {
      if (a.textId === undefined || a.textId === null) textId = customRef.text_id ?? null;
      if (!workId) workId = customRef.work_id;
      if (!targetType) targetType = customRef.target_type;
    } else if (target.includes(':')) {
      // 2. Standard `${textId}:${n}` or `${textId}:fn${k}` lookup
      const colonIdx = target.lastIndexOf(':');
      const prefix = target.slice(0, colonIdx);
      const suffix = target.slice(colonIdx + 1);
      const tRow = this._stmts.getTextWorkById.get(prefix);
      if (tRow) {
        if (a.textId === undefined || a.textId === null) textId = prefix;
        if (!workId) workId = tRow.work_id;
        if (!targetType) targetType = suffix.startsWith('fn') ? 'footnote' : 'block';
      }
    } else {
      // 3. Direct chapter text ID lookup
      const tRow = this._stmts.getTextWorkById.get(target);
      if (tRow) {
        if (a.textId === undefined || a.textId === null) textId = target;
        if (!workId) workId = tRow.work_id;
        if (!targetType) targetType = 'text';
      }
    }

    if (!workId && textId) {
      const tRow = this._stmts.getTextWorkById.get(textId);
      if (tRow) workId = tRow.work_id;
    }
    if (!workId) workId = fileWorkId;
    if (!targetType) targetType = 'block';

    const quote = typeof a.quote === 'string' ? a.quote : (a.quote != null ? safeToString(a.quote) : '');
    const start = typeof a.start === 'number' && Number.isFinite(a.start) ? a.start : 0;
    const end = typeof a.end === 'number' && Number.isFinite(a.end) ? a.end : start + quote.length;
    const hasExplicitId = typeof a.id === 'string' && a.id.length > 0;
    const id = hasExplicitId ? a.id : '';
    const date = typeof a.date === 'string' && a.date ? a.date : todayIso();
    const kind = typeof a.kind === 'string' && a.kind ? a.kind : 'note';
    const note = typeof a.note === 'string' ? a.note : (a.note != null ? safeToString(a.note) : '');

    const norm = {
      id,
      date,
      kind,
      workId,
      textId,
      target,
      targetType,
      quote,
      start,
      end,
      note,
      motifs: Array.isArray(a.motifs) ? a.motifs : [],
      links: Array.isArray(a.links) ? a.links : [],
      ...(Array.isArray(a.uids) && a.uids.length > 0 ? { uids: a.uids } : {}),
      ...(typeof a.waits === 'string' ? { waits: a.waits } : {}), ...(typeof a.was?.target === 'string' ? { was: a.was } : {}), // its book was read in again: see import/place-marks.mjs
    };
    const place = notePlace({ ...norm, further: a.further });
    if (place.further) norm.further = place.further.map(span);
    if (place.unplacedBlocks) norm.unplacedBlocks = place.unplacedBlocks;
    norm.rev = annotationRevision(norm, fileWorkId);
    if (typeof a.source === 'string' && a.source) norm.source = a.source; // where it was made, when that was not here
    return {
      hasExplicitId,
      norm,
    };
  }

  /** Matches every mark with its chapter again, and gives the changes: the marks that had to be written. */
  _reconcileAnnotationsIfNeeded() {
    const changes = [];
    const countRow = this._stmts.countAnnotations.get();
    const nfc = (text) => sqlStr(text).normalize('NFC');

    this._runTx(() => {
      if (this.getMeta('marks_due')) this.setMeta('marks_due', '');
      if (!countRow || Number(countRow.c) === 0) return;
      const rows = this._stmts.allAnnotationsRaw.all();
      for (const r of rows) {
        let parsed;
        try { parsed = JSON.parse(r.raw_json); } catch { continue; }
        if (!parsed || typeof parsed !== 'object') continue;
        const { hasExplicitId, norm } = this._resolveAnnotationRow(parsed, r.file_work_id);
        const data = JSON.stringify(norm);
        const wRow = this._stmts.getWorkById.get(norm.workId);
        const author = wRow ? sqlStr(wRow.author) : '';
        const title = wRow ? sqlStr(wRow.short) : sqlStr(norm.workId);
        // Most marks belong to books that did not change: what already stands there is not written again.
        if (data === r.data_json && nfc(author) === r.said_author && nfc(title) === r.said_title) continue;
        this._stmts.upsertAnnotation.run(
          sqlStr(r.file_name),
          sqlInt(r.seq),
          sqlStr(norm.id),
          hasExplicitId ? 1 : 0,
          sqlStr(r.file_work_id),
          sqlStr(norm.workId),
          sqlNullableStr(norm.textId),
          sqlStr(norm.target),
          sqlStr(norm.targetType),
          sqlStr(norm.date),
          sqlStr(norm.kind),
          sqlStr(norm.quote),
          sqlStr(norm.note),
          r.raw_json,
          data
        );
        const id = sqlStr(norm.id || `a-${r.file_work_id}-${r.seq}`);
        changes.push({ kind: 'annotation', action: 'updated', id, workId: norm.workId, textId: norm.textId });
        const content = [norm.note, norm.quote].filter(Boolean).join('\n\n');
        this._stmts.upsertSearch.run(
          `note-row:${r.file_name}:${r.seq}`,
          'note',
          id,
          sqlStr(norm.workId),
          sqlNullableStr(norm.textId),
          sqlStr(norm.target),
          author,
          title,
          sqlStr(norm.kind),
          sqlStr(norm.date),
          sqlStr(content)
        );
      }
    });
    return changes;
  }

  // A scan has the names for conflict detection already. A single edit
  // needs a fresh listing. Neither keeps the directory across scans.
  async _syncSingleNoteFile(fileName, existingFiles, siblings = null) {
    const rel = `notes/${fileName}`;
    const notesDir = path.join(this.archiveDir, 'notes');
    const siblingNames = siblings ?? (await safeReadDir(notesDir)).filter((d) => d.isFile()).map((d) => d.name);
    if (isSyncTempFile(fileName) || detectCloudPlaceholder(fileName) || parseConflictFilename(fileName, siblingNames, { allowAmbiguous: true }) !== null) {
      return { scanned: 1, updated: 0, removed: 0, changes: [] };
    }
    const filePath = path.join(notesDir, fileName);
    const st = await safeStat(filePath, this.archiveDir, rel);
    const prevRow = existingFiles.get(rel);
    if (st === UNREADABLE) {
      return { scanned: 1, updated: 0, removed: 0, changes: [] };
    }

    if (!st || !st.isFile()) {
      if (!prevRow) return { scanned: 1, updated: 0, removed: 0, changes: [] };
      const changes = [];
      this._runTx(() => {
        const oldRows = this._stmts.selectAnnotationsByFile.all(fileName);
        for (const r of oldRows) {
          this._stmts.deleteSearchByKey.run(`note-row:${fileName}:${r.seq}`);
          changes.push({ kind: 'annotation', action: 'removed', id: r.id, workId: path.basename(fileName, '.jsonl') });
        }
        this._stmts.deleteAnnotationsByFile.run(fileName);
        this._stmts.deleteFile.run(rel);
      });
      return { scanned: 1, updated: 0, removed: 1, changes };
    }

    if (isSameStat(st, prevRow)) {
      return { scanned: 1, updated: 0, removed: 0, changes: [] };
    }

    const raw = await safeReadText(filePath, this.archiveDir, rel);
    if (raw === UNREADABLE || raw == null) return { scanned: 1, updated: 0, removed: 0, changes: [] };
    // Guard against half-written JSONL arriving over a slow sync: if the last non-empty line is
    // truncated JSON and we already indexed this file, keep the previous index until sync finishes.
    const trimmedEnd = raw.replace(/\r\n/g, '\n').trimEnd();
    if (trimmedEnd.length > 0 && prevRow) {
      const lastNl = trimmedEnd.lastIndexOf('\n');
      const lastLine = lastNl === -1 ? trimmedEnd : trimmedEnd.slice(lastNl + 1);
      try {
        JSON.parse(lastLine);
      } catch {
        return { scanned: 1, updated: 0, removed: 0, changes: [] };
      }
    }
    const rows = parseJsonl(raw);
    const fileWorkId = path.basename(fileName, '.jsonl');
    const changes = [];

    this._runTx(() => {
      const oldRows = this._stmts.selectAnnotationsByFile.all(fileName);
      const oldIds = new Set(oldRows.map((r) => r.id).filter(Boolean));
      for (const r of oldRows) {
        this._stmts.deleteSearchByKey.run(`note-row:${fileName}:${r.seq}`);
      }
      this._stmts.deleteAnnotationsByFile.run(fileName);

      const newIds = new Set();
      let seq = 0;
      for (const a of rows) {
        if (!a || typeof a !== 'object' || Array.isArray(a)) continue;
        seq++;
        const { hasExplicitId, norm } = this._resolveAnnotationRow(a, fileWorkId);
        const rawJson = JSON.stringify(a);

        this._stmts.upsertAnnotation.run(
          sqlStr(fileName),
          sqlInt(seq),
          sqlStr(norm.id),
          hasExplicitId ? 1 : 0,
          sqlStr(fileWorkId),
          sqlStr(norm.workId),
          sqlNullableStr(norm.textId),
          sqlStr(norm.target),
          sqlStr(norm.targetType),
          sqlStr(norm.date),
          sqlStr(norm.kind),
          sqlStr(norm.quote),
          sqlStr(norm.note),
          rawJson,
          JSON.stringify(norm)
        );

        const wRow = this._stmts.getWorkById.get(norm.workId);
        const content = [norm.note, norm.quote].filter(Boolean).join('\n\n');
        this._stmts.upsertSearch.run(
          `note-row:${fileName}:${seq}`,
          'note',
          sqlStr(norm.id || `a-${fileWorkId}-${seq}`),
          sqlStr(norm.workId),
          sqlNullableStr(norm.textId),
          sqlStr(norm.target),
          wRow ? sqlStr(wRow.author) : '',
          wRow ? sqlStr(wRow.short) : sqlStr(norm.workId),
          sqlStr(norm.kind),
          sqlStr(norm.date),
          sqlStr(content)
        );

        const changeId = norm.id || `a-${fileWorkId}-${seq}`;
        if (norm.id) newIds.add(norm.id);
        changes.push({
          kind: 'annotation',
          action: oldIds.has(norm.id) ? 'updated' : 'added',
          id: changeId,
          workId: norm.workId,
          textId: norm.textId,
        });
      }

      for (const oldId of oldIds) {
        if (!newIds.has(oldId)) {
          changes.push({ kind: 'annotation', action: 'removed', id: oldId, workId: fileWorkId });
        }
      }

      this._stmts.upsertFile.run(rel, 'notes', sqlStr(fileWorkId), sqlReal(st.mtimeMs), sqlInt(st.size));
    });

    return { scanned: 1, updated: 1, removed: 0, changes };
  }

  async _syncSingleManuscript(dirName, existingFiles) {
    const msDir = path.join(this.archiveDir, 'manuscripts', dirName);
    const metaRel = `manuscripts/${dirName}/manuscript.json`;
    const metaStat = await safeStat(path.join(msDir, 'manuscript.json'));
    const allMdNames = (await safeReadDir(msDir))
      .filter((d) => d.isFile() && d.name.toLowerCase().endsWith('.md'))
      .map((d) => d.name);
    const mdEntries = allMdNames
      .filter((name) => !isSyncTempFile(name) && !detectCloudPlaceholder(name) && copyOfChapter(name, allMdNames) === null)
      .sort(naturalSort);

    const plansInfo = await inspectPlansDirAt(msDir);
    const plansDir = plansInfo.dir;
    if (plansInfo.exists && plansInfo.safe) {
      await recoverPendingPlanRenames(plansDir);
    }
    const rawPlanFiles = plansInfo.exists && plansInfo.safe ? await listSafePlanFiles(plansDir) : [];
    const allPlanNames = rawPlanFiles.map((f) => f.name);
    const safePlanByName = new Map(rawPlanFiles.map((f) => [f.name, f.st]));
    const planEntries = allPlanNames
      .filter((name) => !isSyncTempFile(name) && !detectCloudPlaceholder(name) && parseConflictFilename(name, allPlanNames, { allowAmbiguous: true }) === null)
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

    let scanned = 1;
    const mdStats = [];
    for (const fn of mdEntries) {
      const st = await safeStat(path.join(msDir, fn));
      scanned++;
      if (st && st.isFile()) mdStats.push({ fileName: fn, rel: `manuscripts/${dirName}/${fn}`, st });
    }
    const planStats = [];
    for (const fn of planEntries) {
      const st = safePlanByName.get(fn);
      scanned++;
      if (st && st.isFile()) planStats.push({ fileName: fn, rel: `manuscripts/${dirName}/plans/${fn}`, st });
    }

    const prevRels = [...this._rowsUnder(`manuscripts/${dirName}`).keys()];

    if ((!metaStat || !metaStat.isFile()) && mdStats.length === 0 && planStats.length === 0) {
      if (prevRels.length === 0 && !this._stmts.getManuscriptByDir.get(dirName)) {
        return { scanned, updated: 0, removed: 0, changes: [] };
      }
      const st = this._deleteManuscriptFromDb(dirName);
      return { scanned, updated: 0, removed: prevRels.length || st.removed, changes: st.changes };
    }

    const currentRelSet = new Set([...mdStats.map((m) => m.rel), ...planStats.map((p) => p.rel)]);
    if (metaStat && metaStat.isFile()) currentRelSet.add(metaRel);

    let anyChanged = prevRels.length !== currentRelSet.size;
    if (!anyChanged && metaStat && metaStat.isFile()) {
      if (!isSameStat(metaStat, existingFiles.get(metaRel))) anyChanged = true;
    }
    if (!anyChanged) {
      for (const m of [...mdStats, ...planStats]) {
        if (!isSameStat(m.st, existingFiles.get(m.rel))) {
          anyChanged = true;
          break;
        }
      }
    }
    const counted = this.getMeta('drafts_counted') === '1';
    if (!anyChanged && counted) {
      return { scanned, updated: 0, removed: 0, changes: [] };
    }

    const msRaw = metaStat && metaStat.isFile() ? await safeReadJson(path.join(msDir, 'manuscript.json'), this.archiveDir, metaRel) : null;
    if (msRaw === UNREADABLE) {
      return { scanned, updated: 0, removed: 0, changes: [] };
    }
    if (metaStat && metaStat.isFile() && metaStat.size > 0 && msRaw === null && this._stmts.getManuscriptByDir.get(dirName)) {
      // Half-written manuscript.json during sync: keep previous indexed manuscript until complete.
      return { scanned, updated: 0, removed: 0, changes: [] };
    }
    const ms = msRaw && typeof msRaw === 'object' && !Array.isArray(msRaw) ? msRaw : {};
    const msId = typeof ms.id === 'string' && ms.id ? ms.id : dirName;
    const msStarted = typeof ms.started === 'string' && ms.started ? ms.started : todayIso();

    const declaredChapters = Array.isArray(ms.chapters) ? ms.chapters : [];
    const owners = fileOwners(declaredChapters);
    const mdByName = new Map();
    const mdByKey = new Map();
    const mdByNum = new Map();
    for (const m of mdStats) {
      const read = await safeReadText(path.join(msDir, m.fileName), this.archiveDir, m.rel);
      if (read === UNREADABLE) return { scanned, updated: 0, removed: 0, changes: [] };
      const content = read || '';
      mdByName.set(m.fileName, content);
      mdByKey.set(fileNameKey(m.fileName), { fileName: m.fileName, content });
      const num = numberInName(m.fileName);
      if (num !== null && !mdByNum.has(num) && !isKeptFromObsidian(m.fileName) && !owners.anothers(m.fileName, num)) mdByNum.set(num, { fileName: m.fileName, content });
    }

    const usedMdFiles = new Set();
    const chapters = [];

    for (let i = 0; i < declaredChapters.length; i++) {
      const ch = declaredChapters[i];
      if (!ch || typeof ch !== 'object') continue;
      const n = ch.n != null && !Number.isNaN(Number(ch.n)) ? Number(ch.n) : i + 1;
      const chId = typeof ch.id === 'string' && ch.id ? ch.id : formatChapterId(msId, n);

      let rawMarkdown = '';
      let matchedFile = null;
      if (typeof ch.file === 'string' && mdByName.has(ch.file)) {
        matchedFile = ch.file;
        rawMarkdown = mdByName.get(ch.file);
      } else if (typeof ch.file === 'string' && mdByKey.has(fileNameKey(ch.file))) {
        const hit = mdByKey.get(fileNameKey(ch.file));
        matchedFile = hit.fileName;
        rawMarkdown = hit.content;
      } else if (mdByNum.has(n)) {
        const hit = mdByNum.get(n);
        matchedFile = hit.fileName;
        rawMarkdown = hit.content;
      } else if (typeof ch.rawText === 'string') {
        rawMarkdown = ch.rawText;
      } else if (Array.isArray(ch.text)) {
        rawMarkdown = ch.text.join('\n\n');
      }

      if (matchedFile) usedMdFiles.add(matchedFile);
      const paragraphs = splitParagraphs(rawMarkdown);
      // Still read the file. Only its exact text, under the current counting
      // rules, can spare a recount. A date or a revision alone cannot.
      const prior = counted && this._stmts.wordsForText.get(dirName, chapters.length, rawMarkdown);
      const words = prior ? prior.words : wordsIn(rawMarkdown);

      chapters.push({
        id: chId,
        manuscriptId: msId,
        n,
        title: typeof ch.title === 'string' ? ch.title : `Chapter ${n}`,
        part: ch.part !== undefined ? ch.part : 1,
        words,
        status: (typeof ch.status === 'string' && ch.status) || 'drafting',
        lastEdited: (typeof ch.lastEdited === 'string' && ch.lastEdited) || msStarted,
        summary: typeof ch.summary === 'string' ? ch.summary : '',
        motifs: Array.isArray(ch.motifs) ? ch.motifs : [],
        hasFullText: true,
        text: paragraphs,
        rawText: rawMarkdown,
        ...(matchedFile ? { file: matchedFile } : {}),
        ...(typeof ch.rev === 'string' ? { rev: ch.rev } : {}),
        ...(typeof ch.target === 'number' ? { target: ch.target } : {}),
        ...(ch.formerTitle ? { formerTitle: ch.formerTitle } : {}),
        ...(ch.published ? { published: ch.published } : {}),
      });
    }

    const unlisted = await discoverUnlistedChapters(
      this.archiveDir,
      msId,
      msDir,
      chapters,
      usedMdFiles,
      mdStats.map((m) => m.fileName),
      typeof ms.nextN === 'number' ? ms.nextN : 1
    );
    for (const u of unlisted) {
      const paragraphs = splitParagraphs(u.text);
      chapters.push({
        id: u.id,
        manuscriptId: msId,
        n: u.n,
        title: u.title,
        part: msRaw ? null : 1,
        words: wordsIn(u.text),
        rev: u.rev,
        status: 'drafting',
        lastEdited: msStarted,
        summary: '',
        motifs: [],
        hasFullText: true,
        text: paragraphs,
        rawText: u.text,
        file: u.file,
      });
    }

    // Preserve manuscript.json chapters array order; hand-added .md files follow in natural order.
    const totalWords = chapters.reduce((acc, c) => acc + c.words, 0);
    const kind = (typeof ms.kind === 'string' && ms.kind) || 'novel';

    const msMetaObj = {
      id: msId,
      title: (typeof ms.title === 'string' && ms.title) || dirName,
      subtitle: typeof ms.subtitle === 'string' ? ms.subtitle : '',
      ...(typeof ms.byline === 'string' ? { byline: ms.byline } : {}),
      kind,
      status: (typeof ms.status === 'string' && ms.status) || 'drafting',
      started: msStarted,
      words: totalWords,
      targetWords: typeof ms.targetWords === 'number' && Number.isFinite(ms.targetWords)
        ? ms.targetWords
        : null,
      dayTarget: typeof ms.dayTarget === 'number' && Number.isFinite(ms.dayTarget)
        ? ms.dayTarget
        : null,
      ...(ms.style !== undefined ? { style: ms.style } : {}),
      ...(ms.beside !== undefined ? { beside: ms.beside } : {}),
      epigraph: ms.epigraph ?? null,
      premise: typeof ms.premise === 'string' ? ms.premise : '',
      synopsis: Array.isArray(ms.synopsis) ? ms.synopsis : [],
      repo: ms.repo && typeof ms.repo === 'object' ? ms.repo : {
        name: msId,
        path: '',
        remote: null,
        branch: 'main',
        branches: ['main'],
        commits: 0,
        firstCommit: null,
        lastCommit: null,
        ingested: null,
        lastSync: null,
        head: null,
        recentCommits: [],
        tree: [],
      },
      parts: Array.isArray(ms.parts) ? ms.parts : [],
      characters: Array.isArray(ms.characters) ? ms.characters : [],
      motifs: Array.isArray(ms.motifs) ? ms.motifs : [],
    };

    // Read chapter plans for search indexing without adding plan words to manuscript word counts.
    // A plan that cannot be tied to its chapter under the current numbering with certainty stays searchable
    // by the person, while being marked uncertain (`@uncertain`) so it stays closed to agents.
    const planDocs = [];
    const seenPlanN = new Set();
    const msNumbering = numberingOf(ms);
    const chByN = new Map(chapters.map((c) => [Number(c.n), c]));
    const declaredMissingFileNs = new Set();
    for (let i = 0; i < declaredChapters.length; i++) {
      const dc = declaredChapters[i];
      if (!dc || typeof dc !== 'object' || typeof dc.file !== 'string' || !dc.file) continue;
      const dn = dc.n != null && !Number.isNaN(Number(dc.n)) ? Number(dc.n) : i + 1;
      if (!mdByName.has(dc.file) && !mdByKey.has(fileNameKey(dc.file)) && !mdByNum.has(dn)) {
        declaredMissingFileNs.add(dn);
      }
    }
    for (const p of planStats) {
      const m = /^(\d+)(?:-[^.]+)?\.md$/i.exec(p.fileName);
      if (!m) continue;
      const n = Number(m[1]);
      if (!Number.isInteger(n) || n < 1 || seenPlanN.has(n)) continue;
      seenPlanN.add(n);
      const readPlan = await safeReadText(path.join(plansDir, p.fileName), this.archiveDir, p.rel);
      if (readPlan === UNREADABLE) return { scanned, updated: 0, removed: 0, changes: [] };
      const rawPlan = readPlan || '';
      const parsed = parsePlan(rawPlan);
      const planText = [parsed.plan, ...parsed.scenes, ...parsed.lines, ...parsed.questions]
        .filter(Boolean)
        .join('\n\n')
        .trim();
      if (!planText) continue;
      const nn = String(n).padStart(2, '0');
      const ch = chByN.get(n);
      const planNumbering = parsed.numbering || FIRST;
      const tied = Boolean(ch) && !declaredMissingFileNs.has(n) && planNumbering === msNumbering;
      planDocs.push({
        nn,
        chId: tied ? (ch.id || formatChapterId(msMetaObj.id, n)) : `${formatChapterId(msMetaObj.id, n)}@uncertain`,
        chTitle: ch?.title || `Chapter ${n}`,
        lastEdited: ch?.lastEdited || msStarted,
        text: planText,
      });
    }

    const changes = [];
    const msChPrefix = `ms-ch:${dirName}:`;
    const msPlanPrefix = `ms-plan:${dirName}:`;
    const msFilePrefix = `manuscripts/${dirName}/`;
    this._runTx(() => {
      const oldMs = this._stmts.getManuscriptByDir.get(dirName);
      // Search keys follow array positions. A shorter book must leave no
      // tail behind, and its title belongs to every search result.
      const keep = counted && oldMs?.id === msId && oldMs.title === msMetaObj.title &&
        this._stmts.countMsChapters.get(dirName).n === chapters.length;
      if (!keep) {
        this._stmts.deleteSearchByPrefix.run(msChPrefix, msChPrefix);
        this._stmts.deleteMsChaptersByDir.run(dirName);
      }
      this._stmts.deleteSearchByPrefix.run(msPlanPrefix, msPlanPrefix);
      this._stmts.deleteSearchByKey.run(`ms-dir:${dirName}`);
      this._stmts.deleteManuscriptByDir.run(dirName);
      this._stmts.deleteFilesByPrefix.run(msFilePrefix);

      this._stmts.upsertManuscript.run(
        sqlStr(dirName),
        sqlStr(msMetaObj.id),
        sqlStr(msMetaObj.title),
        sqlStr(msMetaObj.kind),
        sqlStr(msMetaObj.started),
        sqlInt(msMetaObj.words),
        JSON.stringify(msMetaObj)
      );

      this._stmts.upsertSearch.run(
        `ms-dir:${dirName}`,
        'manuscript',
        sqlStr(msMetaObj.id),
        sqlStr(msMetaObj.id),
        null,
        null,
        '',
        sqlStr(msMetaObj.title),
        sqlStr(msMetaObj.subtitle || msMetaObj.kind),
        sqlStr(msMetaObj.started),
        sqlStr([msMetaObj.premise, ...(msMetaObj.synopsis || [])].map((x) => safeToString(x)).filter(Boolean).join('\n\n'))
      );

      for (let i = 0; i < chapters.length; i++) {
        const ch = chapters[i], data = JSON.stringify(ch);
        // Compare all the fields, including order-dependent ids, summaries
        // for empty chapters, and the text itself, inside the transaction.
        if (keep && this._stmts.sameMsChapter.get(dirName, i, data) &&
            this._stmts.getSearchDocId.get(msChPrefix + i)) continue;
        this._stmts.upsertMsChapter.run(
          sqlStr(dirName),
          sqlInt(i),
          sqlStr(ch.id),
          sqlStr(msMetaObj.id),
          sqlInt(ch.n),
          sqlNullableStr(ch.file),
          sqlStr(ch.title),
          sqlInt(ch.words),
          sqlStr(ch.lastEdited),
          data,
          sqlStr(ch.rawText)
        );
        this._stmts.upsertSearch.run(
          `ms-ch:${dirName}:${i}`,
          'manuscript',
          sqlStr(ch.id),
          sqlStr(msMetaObj.id),
          sqlStr(ch.id),
          null,
          '',
          sqlStr(`${msMetaObj.title} · ${ch.title}`),
          sqlStr(ch.title),
          sqlStr(ch.lastEdited),
          sqlStr(ch.rawText || ch.summary || '')
        );
      }

      for (const pd of planDocs) {
        this._stmts.upsertSearch.run(
          `ms-plan:${dirName}:${pd.nn}`,
          'manuscript',
          sqlStr(pd.chId),
          sqlStr(msMetaObj.id),
          sqlStr(pd.chId),
          'plan',
          '',
          sqlStr(`${msMetaObj.title} · ${pd.chTitle}`),
          'Plan',
          sqlStr(pd.lastEdited),
          sqlStr(pd.text)
        );
      }

      if (metaStat && metaStat.isFile()) {
        this._stmts.upsertFile.run(metaRel, 'ms_meta', sqlStr(msMetaObj.id), sqlReal(metaStat.mtimeMs), sqlInt(metaStat.size));
      }
      for (const m of mdStats) {
        this._stmts.upsertFile.run(m.rel, 'ms_md', sqlStr(msMetaObj.id), sqlReal(m.st.mtimeMs), sqlInt(m.st.size));
      }
      for (const p of planStats) {
        this._stmts.upsertFile.run(p.rel, 'ms_plan', sqlStr(msMetaObj.id), sqlReal(p.st.mtimeMs), sqlInt(p.st.size));
      }

      changes.push({
        kind: 'manuscript',
        action: oldMs ? 'updated' : 'added',
        id: msMetaObj.id,
      });
    });

    return { scanned, updated: mdStats.length + planStats.length + (metaStat ? 1 : 0), removed: 0, changes };
  }

  /**
   * An entry that comes or goes can change the id of others of that day, whose own files are as they were. The rows
   * get the ids that `memoryEntries` gives, so whoever reads them (the search, the discoveries) knows an entry by
   * the id that the page and the privacy rules know it by.
   */
  _settleEntryIds() {
    if (this.closed || !this.db) return [];
    const was = new Map(this._stmts.allMemoryIds.all().map((r) => [r.rel_path, r.id]));
    const moved = memoryEntries(this.db).filter(({ rel_path: rel, m }) => was.get(rel) !== m.id);
    if (!moved.length) return [];
    this._runTx(() => {
      const entry = this.db.prepare("UPDATE memories SET id = ?, data_json = json_set(data_json, '$.id', ?) WHERE rel_path = ?");
      const doc = this.db.prepare('UPDATE search_docs SET entity_id = ? WHERE ref_key = ?');
      const file = this.db.prepare('UPDATE files SET entity_id = ? WHERE rel_path = ?');
      for (const { rel_path: rel, m } of moved) {
        entry.run(m.id, m.id, rel);
        doc.run(m.id, `mem-file:${rel}`);
        file.run(m.id, rel);
      }
    });
    return moved.map(({ m }) => ({ kind: 'memory', action: 'updated', id: m.id }));
  }

  async _syncSingleMemoryFile(relPath, existingFiles) {
    const absPath = path.join(this.archiveDir, ...relPath.split('/'));
    const memBase = path.posix.basename(relPath);
    const siblingNames = (await safeReadDir(path.dirname(absPath))).filter((d) => d.isFile()).map((d) => d.name);
    if (isSyncTempFile(memBase) || detectCloudPlaceholder(memBase) || (await copyOfEntry(path.dirname(absPath), memBase, siblingNames))) {
      return { scanned: 1, updated: 0, removed: 0, changes: [] };
    }
    const st = await safeStat(absPath, this.archiveDir, relPath);
    const prevRow = existingFiles.get(relPath);
    if (st === UNREADABLE) {
      return { scanned: 1, updated: 0, removed: 0, changes: [] };
    }

    if (!st || !st.isFile()) {
      if (!prevRow) return { scanned: 1, updated: 0, removed: 0, changes: [] };
      const changes = [];
      this._runTx(() => {
        const oldMem = this._stmts.getMemoryByRel.get(relPath);
        if (oldMem) {
          this._stmts.deleteSearchByKey.run(`mem-file:${relPath}`);
          this._stmts.deleteMemoryByRel.run(relPath);
          changes.push({ kind: 'memory', action: 'removed', id: oldMem.id });
        }
        this._stmts.deleteFile.run(relPath);
      });
      return { scanned: 1, updated: 0, removed: 1, changes };
    }

    if (isSameStat(st, prevRow)) {
      return { scanned: 1, updated: 0, removed: 0, changes: [] };
    }

    const readRaw = await safeReadText(absPath, this.archiveDir, relPath);
    if (readRaw === UNREADABLE) {
      return { scanned: 1, updated: 0, removed: 0, changes: [] };
    }
    const raw = readRaw || '';
    const fileName = path.posix.basename(relPath);
    const { fm, body } = parseFrontMatter(raw.replace(/^\uFEFF/, ''));
    const baseName = path.basename(fileName, '.md');
    const dateMatch = /^(\d{4}-\d{2}-\d{2})(?:-(.+))?$/.exec(baseName);
    const date = (typeof fm.date === 'string' && fm.date) || (dateMatch ? dateMatch[1] : todayIso(st.mtime));
    const slug = (dateMatch && dateMatch[2]) ? dateMatch[2] : slugify(typeof fm.title === 'string' ? fm.title : baseName, 'entry');

    const paragraphs = splitParagraphs(body);
    const title = entryTitle(fm, baseName);
    const links = Array.isArray(fm.links) ? fm.links : (typeof fm.links === 'string' ? [fm.links] : []);
    const motifs = Array.isArray(fm.motifs) ? fm.motifs : (typeof fm.motifs === 'string' ? [fm.motifs] : []);
    const turns = Array.isArray(fm.turns) ? fm.turns : null;
    const words = wordCount(paragraphs) + (turns ? wordCount(turns.map((t) => (t && t.text) || '')) : 0);
    const rawId = typeof fm.id === 'string' && fm.id ? fm.id : (baseName.startsWith('h-') ? baseName : `h-${date}`);

    const changes = [];
    this._runTx(() => {
      const oldMem = this._stmts.getMemoryByRel.get(relPath);
      const otherIds = new Set(
        this._stmts.allMemoryIds.all()
          .filter((r) => r.rel_path !== relPath)
          .map((r) => r.id)
      );

      let id = rawId;
      if (otherIds.has(id)) {
        id = `h-${date}-${slug}`;
        let suffix = 2;
        while (otherIds.has(id)) {
          id = `h-${date}-${slug}-${suffix++}`;
        }
      }

      const memObj = {
        id,
        date,
        kind: (typeof fm.kind === 'string' && fm.kind) || 'journal',
        title,
        text: paragraphs,
        place: typeof fm.place === 'string' ? fm.place : null,
        source: typeof fm.source === 'string' && fm.source ? fm.source : fileName,
        with: typeof fm.with === 'string' ? fm.with : null,
        voice: (typeof fm.voice === 'string' && fm.voice) || 'human',
        links,
        motifs,
        words,
        ...(turns ? { turns } : {}),
      };

      this._stmts.upsertMemory.run(
        sqlStr(relPath),
        sqlStr(memObj.id),
        sqlStr(rawId),
        sqlStr(slug),
        sqlStr(fileName),
        sqlStr(memObj.date),
        sqlStr(memObj.kind),
        sqlStr(memObj.title),
        sqlStr(memObj.voice),
        sqlInt(memObj.words),
        JSON.stringify(memObj)
      );

      const contentParts = [...paragraphs];
      if (turns) {
        for (const t of turns) {
          if (t && t.text) contentParts.push(safeToString(t.text));
        }
      }
      this._stmts.upsertSearch.run(
        `mem-file:${relPath}`,
        'memory',
        sqlStr(memObj.id),
        null,
        null,
        null,
        '',
        sqlStr(memObj.title),
        sqlStr(memObj.kind),
        sqlStr(memObj.date),
        sqlStr(contentParts.join('\n\n'))
      );

      this._stmts.upsertFile.run(relPath, 'memory', sqlStr(memObj.id), sqlReal(st.mtimeMs), sqlInt(st.size));
      changes.push({
        kind: 'memory',
        action: oldMem ? 'updated' : 'added',
        id: memObj.id,
      });
    });

    return { scanned: 1, updated: 1, removed: 0, changes };
  }

  async _syncSingleAgent(agentId, existingFiles) {
    const agentDir = path.join(this.archiveDir, 'memory', 'agents', agentId);
    const files = (await safeReadDir(agentDir))
      .filter((d) => d.isFile() && d.name.toLowerCase().endsWith('.jsonl'))
      .map((d) => d.name)
      .sort(naturalSort);

    const fileStats = [];
    for (const fn of files) {
      const st = await safeStat(path.join(agentDir, fn));
      if (st && st.isFile()) {
        fileStats.push({ fileName: fn, rel: `memory/agents/${agentId}/${fn}`, st });
      }
    }

    const prevRels = [...this._rowsUnder(`memory/agents/${agentId}`).keys()];

    let anyChanged = prevRels.length !== fileStats.length;
    if (!anyChanged) {
      for (const f of fileStats) {
        if (!isSameStat(f.st, existingFiles.get(f.rel))) {
          anyChanged = true;
          break;
        }
      }
    }
    if (!anyChanged) {
      return { scanned: fileStats.length, updated: 0, removed: 0, changes: [] };
    }

    const buckets = { understanding: [], interpretations: [], hypotheses: [], research: [] };
    const entries = [];
    const allFileRows = [];
    const usedIds = new Set();
    const trashEntries = await safeReadDir(path.join(this.archiveDir, 'trash', 'agent-memory'));
    const agentPrefix = { claude: 'cl', codex: 'cx', antigravity: 'ag' }[agentId] || agentId.slice(0, 2);
    const trashIdRe = new RegExp(`-(${agentPrefix}-[uihr]-\\d+)\\.json$`);
    for (const td of trashEntries) {
      if (!td.isFile()) continue;
      const m = trashIdRe.exec(td.name);
      if (m) usedIds.add(m[1]);
    }
    for (const f of fileStats) {
      const raw = await safeReadText(path.join(agentDir, f.fileName), this.archiveDir, f.rel);
      if (raw === UNREADABLE) return { scanned: fileStats.length, updated: 0, removed: 0, changes: [] };
      const rows = parseJsonl(raw);
      allFileRows.push({ fileName: f.fileName, rows });
      for (const entry of rows) {
        if (entry && typeof entry === 'object' && !Array.isArray(entry) && typeof entry.id === 'string' && entry.id.trim()) {
          usedIds.add(entry.id.trim());
        }
      }
    }
    for (const { fileName, rows } of allFileRows) {
      let fileSeq = 0;
      for (const entry of rows) {
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
        const bucket = bucketForEntry(entry, fileName);
        const norm = normalizeAgentEntry(agentId, bucket, entry, buckets[bucket].length, usedIds);
        buckets[bucket].push(norm);
        entries.push({ bucket, fileName, seq: fileSeq++, norm });
      }
    }

    const changes = [];
    const agentSearchPrefix = `agent-row:${agentId}:`;
    const agentFilePrefix = `memory/agents/${agentId}/`;
    this._runTx(() => {
      this._stmts.deleteSearchByPrefix.run(agentSearchPrefix, agentSearchPrefix);
      this._stmts.deleteAgentMemoryByAgent.run(agentId);
      this._stmts.deleteFilesByPrefix.run(agentFilePrefix);

      for (const { bucket, fileName, seq, norm } of entries) {
        const dt = sqlStr(norm.date || norm.updated || norm.created, '');
        const title = sqlStr(norm.title || norm.claim || norm.question || norm.id, '');
        this._stmts.upsertAgentMemory.run(
          sqlStr(agentId),
          sqlStr(fileName),
          sqlInt(seq),
          sqlStr(norm.id),
          sqlStr(bucket),
          dt,
          title,
          JSON.stringify(norm)
        );
        const contentParts = [norm.text, norm.claim, norm.summary, ...(Array.isArray(norm.findings) ? norm.findings : [])]
          .filter((x) => x != null && x !== '')
          .map((x) => safeToString(x))
          .filter(Boolean);
        this._stmts.upsertSearch.run(
          `agent-row:${agentId}:${fileName}:${seq}`,
          'agent',
          sqlStr(norm.id),
          null,
          null,
          sqlNullableStr(norm.target),
          sqlStr(agentId),
          title,
          sqlStr(norm.kind),
          dt,
          sqlStr(contentParts.join('\n\n'))
        );
      }

      for (const f of fileStats) {
        this._stmts.upsertFile.run(f.rel, 'agent_memory', sqlStr(agentId), sqlReal(f.st.mtimeMs), sqlInt(f.st.size));
      }

      changes.push({ kind: 'agent-memory', action: 'updated', id: agentId });
    });

    return { scanned: fileStats.length, updated: fileStats.length, removed: Math.max(0, prevRels.length - fileStats.length), changes };
  }

  async _syncSingleSummonFile(fileName, existingFiles) {
    const rel = `summons/${fileName}`;
    const filePath = path.join(this.archiveDir, 'summons', fileName);
    const st = await safeStat(filePath, this.archiveDir, rel);
    const prevRow = existingFiles.get(rel);
    if (st === UNREADABLE) {
      return { scanned: 1, updated: 0, removed: 0, changes: [] };
    }

    if (!st || !st.isFile()) {
      if (!prevRow) return { scanned: 1, updated: 0, removed: 0, changes: [] };
      const changes = [];
      this._runTx(() => {
        const oldS = this._stmts.getSummonByFile.get(fileName);
        if (oldS) {
          this._stmts.deleteSearchByKey.run(`summon-file:${fileName}`);
          this._stmts.deleteSummonByFile.run(fileName);
          changes.push({ kind: 'summons', action: 'removed', id: oldS.id });
        }
        this._stmts.deleteFile.run(rel);
      });
      return { scanned: 1, updated: 0, removed: 1, changes };
    }

    if (isSameStat(st, prevRow)) {
      return { scanned: 1, updated: 0, removed: 0, changes: [] };
    }

    const s = await safeReadJson(filePath, this.archiveDir, rel);
    if (s === UNREADABLE) {
      return { scanned: 1, updated: 0, removed: 0, changes: [] };
    }
    const changes = [];
    this._runTx(() => {
      const oldS = this._stmts.getSummonByFile.get(fileName);
      if (!s || typeof s !== 'object' || Array.isArray(s)) {
        if (oldS) {
          this._stmts.deleteSearchByKey.run(`summon-file:${fileName}`);
          this._stmts.deleteSummonByFile.run(fileName);
          changes.push({ kind: 'summons', action: 'removed', id: oldS.id });
        }
        this._stmts.upsertFile.run(rel, 'summons', sqlStr(fileName), sqlReal(st.mtimeMs), sqlInt(st.size));
        return;
      }

      const anchorRaw = s.anchor && typeof s.anchor === 'object' ? s.anchor : {};
      const residueRaw = s.residue && typeof s.residue === 'object' ? s.residue : {};
      let response = Array.isArray(s.response)
        ? s.response.map((p) => safeToString(p)).filter(Boolean)
        : (typeof s.response === 'string' && s.response.trim() ? splitParagraphs(s.response) : []);
      if (response.length === 0 && Array.isArray(s.turns)) {
        const firstDone = s.turns.find((t) => t && t.by && t.by !== 'you' && t.status !== 'failed' && typeof t.text === 'string' && t.text.trim());
        if (firstDone) response = splitParagraphs(firstDone.text);
      }

      const turnHorizons = Array.isArray(s.turns)
        ? s.turns.map((t) => t?.knows?.horizon).filter((h) => h && Number.isInteger(h.chapterIdx) && Number.isInteger(h.blockIdx))
        : [];
      const allHorizons = [s.horizon, s.explain?.horizon, ...turnHorizons]
        .filter((h) => h && Number.isInteger(h.chapterIdx) && Number.isInteger(h.blockIdx));
      let maxHorizon = null;
      for (const h of allHorizons) {
        if (!maxHorizon || h.chapterIdx > maxHorizon.chapterIdx || (h.chapterIdx === maxHorizon.chapterIdx && h.blockIdx > maxHorizon.blockIdx)) {
          maxHorizon = h;
        }
      }

      const date = (typeof s.date === 'string' && s.date) || todayIso();
      const answeredAt = answeredAtOf(s) || date;
      const norm = {
        id: (typeof s.id === 'string' && s.id) || path.basename(fileName, '.json'),
        ...(s.kind === 'explain' ? { kind: 'explain', ...(s.explain && typeof s.explain === 'object' ? { explain: s.explain } : {}) } : {}),
        ...(maxHorizon ? { horizon: maxHorizon } : {}),
        date,
        answeredAt,
        surface: (typeof s.surface === 'string' && s.surface) || 'reader',
        agent: (typeof s.agent === 'string' && s.agent) || 'claude',
        anchor: {
          ref: anchorRaw.ref || anchorRaw.block || anchorRaw.textId || null,
          ...(typeof anchorRaw.textId === 'string' && { textId: anchorRaw.textId }),
          ...(typeof anchorRaw.block === 'string' && { block: anchorRaw.block }),
          ...(Number.isInteger(anchorRaw.start) && anchorRaw.start >= 0 && { start: anchorRaw.start }),
          ...(Number.isInteger(anchorRaw.end) && anchorRaw.end >= 0 && { end: anchorRaw.end }),
          ...(Array.isArray(anchorRaw.blockRefs) && { blockRefs: anchorRaw.blockRefs }),
          ...(anchorRaw.chosen === true && { chosen: true }),
          quote: typeof anchorRaw.quote === 'string' ? anchorRaw.quote : '',
        },
        prompt: typeof s.prompt === 'string' ? s.prompt : (Array.isArray(s.prompt) ? s.prompt.map((x) => safeToString(x)).join(' ') : ''),
        response,
        followups: Array.isArray(s.followups) ? s.followups : [],
        ...(Array.isArray(s.two) ? { two: s.two.map((a) => safeToString(a)), parting: partingOf(s), response: saidByTwo(s) } : brokeOff(s) ? { broke: brokeOff(s) } : {}),
        residue: {
          gloss: typeof residueRaw.gloss === 'string' ? residueRaw.gloss : '',
          crossrefs: Array.isArray(residueRaw.crossrefs) ? residueRaw.crossrefs : [],
          memory: Array.isArray(residueRaw.memory) ? residueRaw.memory : [],
          ...(residueRaw.hypothesis ? { hypothesis: residueRaw.hypothesis } : {}),
        },
      };

      this._stmts.upsertSummon.run(
        sqlStr(fileName),
        sqlStr(norm.id),
        sqlStr(norm.date),
        sqlStr(norm.agent),
        sqlStr(norm.surface),
        sqlNullableStr(norm.anchor.ref),
        sqlStr(norm.anchor.quote),
        sqlStr(norm.prompt),
        JSON.stringify(norm)
      );

      const contentParts = [
        norm.prompt,
        norm.anchor.quote,
        norm.two ? '' : norm.residue.gloss,
        ...norm.response,
        ...norm.followups.map((f) => (f && f.text ? safeToString(f.text) : '')),
      ].filter(Boolean);

      this._stmts.upsertSearch.run(
        `summon-file:${fileName}`,
        'summons',
        sqlStr(norm.id),
        null,
        null,
        sqlNullableStr(norm.anchor.ref),
        norm.two ? '' : sqlStr(norm.agent),
        sqlStr((!norm.two && norm.residue.gloss) || norm.prompt || norm.id),
        sqlStr(norm.surface),
        sqlStr(norm.date),
        sqlStr(contentParts.join('\n\n'))
      );

      this._stmts.upsertFile.run(rel, 'summons', sqlStr(norm.id), sqlReal(st.mtimeMs), sqlInt(st.size));
      changes.push({
        kind: 'summons',
        action: oldS ? 'updated' : 'added',
        id: norm.id,
      });
    });

    return { scanned: 1, updated: 1, removed: 0, changes };
  }

  async _syncStateFile(existingFiles) {
    const rel = 'state.json';
    const filePath = path.join(this.archiveDir, 'state.json');
    const st = await safeStat(filePath, this.archiveDir, rel);
    const prevRow = existingFiles.get(rel);
    if (st === UNREADABLE) {
      return { scanned: 1, updated: 0, removed: 0, changes: [] };
    }

    if (!st || !st.isFile()) {
      if (!prevRow) return { scanned: 1, updated: 0, removed: 0, changes: [] };
      this._runTx(() => {
        this._stmts.upsertState.run('{}');
        this._stmts.deleteFile.run(rel);
      });
      return { scanned: 1, updated: 0, removed: 1, changes: [{ kind: 'state', action: 'updated', id: 'state' }] };
    }

    if (isSameStat(st, prevRow)) {
      return { scanned: 1, updated: 0, removed: 0, changes: [] };
    }

    const parsed = await safeReadJson(filePath, this.archiveDir, rel);
    if (parsed === UNREADABLE) {
      return { scanned: 1, updated: 0, removed: 0, changes: [] };
    }
    if (st.size > 0 && parsed === null && prevRow) {
      // Half-written state.json during sync: keep previous indexed state until complete.
      return { scanned: 1, updated: 0, removed: 0, changes: [] };
    }
    let stateObj = {};
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      stateObj = parsed;
    }

    this._runTx(() => {
      this._stmts.upsertState.run(JSON.stringify(stateObj));
      this._stmts.upsertFile.run(rel, 'state', 'state', sqlReal(st.mtimeMs), sqlInt(st.size));
    });
    return { scanned: 1, updated: 1, removed: 0, changes: [{ kind: 'state', action: 'updated', id: 'state' }] };
  }

  /**
   * Where every link between notes leads. `changed`: only these notes came, went or are called otherwise, each
   * `{ id, rel_path, file_name, ext, title, aliases_json }` as it was or as it is now. Then only their own links are looked
   * at, and those that end in one of their names.
   */
  _addNoteToLinkCache(cache, n) {
    const addToBucket = (map, key, id) => {
      if (!key) return;
      let arr = map.get(key);
      if (!arr) { arr = []; map.set(key, arr); }
      if (!arr.includes(id)) arr.push(id);
    };
    const relKeys = [];
    const stemKeys = [];
    const aliasKeys = [];

    const relLower = n.rel_path.toLowerCase();
    addToBucket(cache.byRelLower, relLower, n.id);
    relKeys.push(relLower);
    if (n.ext && relLower.endsWith(n.ext)) {
      const noExt = relLower.slice(0, -n.ext.length);
      addToBucket(cache.byRelLower, noExt, n.id);
      relKeys.push(noExt);
    }
    const stem = (n.ext && n.file_name.toLowerCase().endsWith(n.ext))
      ? n.file_name.slice(0, -n.ext.length).toLowerCase()
      : n.file_name.toLowerCase();
    if (stem) { addToBucket(cache.byStemLower, stem, n.id); stemKeys.push(stem); }
    const fileLower = n.file_name.toLowerCase();
    if (fileLower) { addToBucket(cache.byStemLower, fileLower, n.id); if (fileLower !== stem) stemKeys.push(fileLower); }
    if (n.title) {
      const t = n.title.toLowerCase();
      addToBucket(cache.byAliasLower, t, n.id);
      aliasKeys.push(t);
    }
    try {
      const aliases = JSON.parse(n.aliases_json || '[]');
      for (const a of aliases) {
        if (a) {
          const al = String(a).toLowerCase();
          addToBucket(cache.byAliasLower, al, n.id);
          aliasKeys.push(al);
        }
      }
    } catch {}
    cache.noteKeysById.set(n.id, { relKeys, stemKeys, aliasKeys });
  }

  _removeNoteFromLinkCache(cache, id) {
    const entry = cache.noteKeysById.get(id);
    if (!entry) return;
    const removeFromBucket = (map, key) => {
      const arr = map.get(key);
      if (!arr) return;
      const idx = arr.indexOf(id);
      if (idx >= 0) arr.splice(idx, 1);
      if (arr.length === 0) map.delete(key);
    };
    for (const k of entry.relKeys) removeFromBucket(cache.byRelLower, k);
    for (const k of entry.stemKeys) removeFromBucket(cache.byStemLower, k);
    for (const k of entry.aliasKeys) removeFromBucket(cache.byAliasLower, k);
    cache.noteKeysById.delete(id);
  }

  _addLinkToCache(cache, id, srcId, targetRaw) {
    const raw = String(targetRaw || '');
    const n1 = lastName(raw);
    const n2 = lastName(safePath(raw));
    const names = n1 === n2 ? [n1] : [n1, n2];
    for (const name of names) {
      let set = cache.linksByLastName.get(name);
      if (!set) { set = new Set(); cache.linksByLastName.set(name, set); }
      set.add(id);
    }
    cache.linkNamesById.set(id, names);
    let bySrc = cache.linkIdsBySrc.get(srcId);
    if (!bySrc) { bySrc = new Set(); cache.linkIdsBySrc.set(srcId, bySrc); }
    bySrc.add(id);
  }

  _removeSrcLinksFromCache(cache, srcId) {
    const bySrc = cache.linkIdsBySrc.get(srcId);
    if (!bySrc) return;
    for (const id of bySrc) {
      const names = cache.linkNamesById.get(id);
      if (names) {
        for (const name of names) {
          const set = cache.linksByLastName.get(name);
          if (set) {
            set.delete(id);
            if (set.size === 0) cache.linksByLastName.delete(name);
          }
        }
        cache.linkNamesById.delete(id);
      }
    }
    cache.linkIdsBySrc.delete(srcId);
  }

  _ensureNoteLinkCache() {
    const dv = this._stmts.dataVersion.get().data_version;
    if (this._noteLinkCache && this._noteLinkCache.dataVersion === dv) return this._noteLinkCache;
    const cache = {
      dataVersion: dv,
      byRelLower: new Map(),
      byStemLower: new Map(),
      byAliasLower: new Map(),
      noteKeysById: new Map(),
      linksByLastName: new Map(),
      linkNamesById: new Map(),
      linkIdsBySrc: new Map(),
    };
    for (const n of this._stmts.allLinkedNoteTargets.all()) {
      this._addNoteToLinkCache(cache, n);
    }
    for (const lnk of this._stmts.allNonExternalNoteLinks.all()) {
      this._addLinkToCache(cache, lnk.id, lnk.src_id, lnk.target_raw);
    }
    this._noteLinkCache = cache;
    return cache;
  }

  _resolveAllNoteLinks(changed = null) {
    const cache = this._ensureNoteLinkCache();
    const { byRelLower, byStemLower, byAliasLower } = cache;

    const resolveTarget = (srcId, targetRaw, kind) => {
      const raw = String(targetRaw || '').trim();
      if (!raw) return { targetId: srcId, status: 'resolved' };

      const srcRel = srcId.startsWith('note:') ? srcId.slice(5) : '';
      const srcDir = path.posix.dirname(srcRel) === '.' ? '' : path.posix.dirname(srcRel);
      const normRaw = toPosixRel(raw);

      if (kind === 'markdown' || normRaw.startsWith('./') || normRaw.startsWith('../')) {
        const joined = path.posix.normalize(srcDir ? `${srcDir}/${normRaw}` : normRaw).toLowerCase();
        const relHits = byRelLower.get(joined);
        if (relHits && relHits.length > 0) return { targetId: relHits[relHits.length - 1], status: 'resolved' };
      }

      const lower = normRaw.toLowerCase();
      const lowerHits = byRelLower.get(lower);
      if (lowerHits && lowerHits.length > 0) return { targetId: lowerHits[lowerHits.length - 1], status: 'resolved' };

      const stemHits = byStemLower.get(lower);
      if (stemHits && stemHits.length === 1) return { targetId: stemHits[0], status: 'resolved' };
      if (stemHits && stemHits.length > 1) return { targetId: null, status: 'ambiguous' };

      const aliasHits = byAliasLower.get(lower);
      if (aliasHits && aliasHits.length === 1) return { targetId: aliasHits[0], status: 'resolved' };
      if (aliasHits && aliasHits.length > 1) return { targetId: null, status: 'ambiguous' };

      return { targetId: null, status: 'unresolved' };
    };

    let links;
    if (changed) {
      const names = new Set(['', '.', '..']); // a link that ends in no name may lead anywhere
      for (const n of changed) {
        let aliases = [];
        try { aliases = JSON.parse(n.aliases_json || '[]'); } catch {}
        const file = n.file_name.toLowerCase();
        for (const name of [file, n.ext && file.endsWith(n.ext) ? file.slice(0, -n.ext.length) : file, n.title, ...aliases]) names.add(lastName(name));
      }
      const wanted = new Set();
      for (const name of names) {
        const ids = cache.linksByLastName.get(name);
        if (ids) for (const id of ids) wanted.add(id);
      }
      for (const { id } of changed) {
        const ids = cache.linkIdsBySrc.get(id);
        if (ids) for (const lid of ids) wanted.add(lid);
      }
      links = [];
      for (const id of wanted) {
        const row = this._stmts.noteLinkById.get(id);
        if (row) links.push(row);
      }
    } else links = this._stmts.allNonExternalNoteLinks.all();
    for (const lnk of links) {
      let res = resolveTarget(lnk.src_id, lnk.target_raw, lnk.kind);
      const safe = res.status === 'unresolved' ? safePath(lnk.target_raw || '') : '';
      if (safe && safe !== lnk.target_raw) res = resolveTarget(lnk.src_id, safe, lnk.kind); // [[What is time?]] is called What is time here
      if (res.targetId !== lnk.target_id || res.status !== lnk.status) {
        this._stmts.updateNoteLinkResolution.run(res.targetId, res.status, lnk.id);
      }
    }
  }

  async _syncLinkedNotes(existingFiles, onlyNoteRels = null, progress = null) {
    const notesRoot = path.join(this.archiveDir, 'memory', 'notes');
    const isFullScan = onlyNoteRels === null;
    const candidates = isFullScan
      ? await walkLinkedNoteFiles(notesRoot)
      : onlyNoteRels.map((rel) => ({
          rel,
          abs: path.join(notesRoot, ...rel.split('/')),
          ext: path.posix.extname(rel).toLowerCase(),
        }));

    const names = new Map(); // the files in each folder
    const besides = (dir) => {
      if (!names.has(dir)) names.set(dir, safeReadDir(dir).then((all) => all.filter((d) => d.isFile()).map((d) => d.name)));
      return names.get(dir);
    };
    const folders = new Map();
    const isRenamed = (dir) => {
      if (!folders.has(dir)) folders.set(dir, calledOtherwise(notesRoot, dir));
      return folders.get(dir);
    };
    const statted = await mapConcurrent(candidates, STAT_CONCURRENCY, async (c) => {
      const fileRel = `memory/notes/${c.rel}`;
      const st = await safeStat(c.abs, this.archiveDir, fileRel);
      if (st === UNREADABLE) {
        return { ...c, fileRel, st: null, unreadable: true };
      }
      if (!isFullScan && st && st.isFile()) {
        const baseName = path.posix.basename(c.rel);
        const sibs = await besides(path.dirname(c.abs));
        if ((!sibs.includes(baseName) && sibs.some((name) => name.toLowerCase() === baseName.toLowerCase())) || (await isRenamed(path.dirname(c.abs)))) {
          return { ...c, fileRel, st: null };
        }
        if (await isWaitingIdenticalCopy(this.archiveDir, `memory/notes/${c.rel}`, { siblingNames: sibs })) {
          return { ...c, fileRel: `memory/notes/${c.rel}`, st: null };
        }
        const noteDir = path.posix.dirname(c.rel) === '.' ? '' : path.posix.dirname(c.rel);
        const seenNotes = knownIndexedNotePaths(this.archiveDir);
        if (isSyncTempFile(baseName) || detectCloudPlaceholder(baseName, st) || (await copyOfNoteOnDisk(this.archiveDir, path.dirname(c.abs), baseName, sibs, { seenNotes, relPrefix: noteDir }))) {
          return { ...c, fileRel, st: null, skippedSyncArtifact: true };
        }
      }
      return { ...c, fileRel, st };
    });
    if (this.closed || !this.db) return { scanned: statted.length, updated: 0, removed: 0, changes: [] };

    const toUpdate = [];
    const toRemove = [];
    const anew = isFullScan && this.getMeta('notes_called_by') !== 'file, 2'; // an older index called some of them otherwise
    for (const item of statted) {
      if (item.skippedSyncArtifact || item.unreadable) continue;
      if (!item.st || !item.st.isFile()) {
        if (existingFiles.has(item.fileRel) || this._stmts.getLinkedNoteByRel.get(item.rel)) {
          toRemove.push(item);
        }
        continue;
      }
      if (anew || !isSameStat(item.st, existingFiles.get(item.fileRel))) {
        toUpdate.push(item);
      }
    }

    if (isFullScan) {
      const diskSet = new Set(statted.filter((s) => (s.st && s.st.isFile()) || s.unreadable).map((s) => s.fileRel));
      for (const [rel, row] of this._rowsUnder('memory/notes')) {
        if (row.kind === 'linked_note' && !diskSet.has(rel)) {
          const noteRel = rel.slice('memory/notes/'.length);
          toRemove.push({ rel: noteRel, fileRel: rel });
        }
      }
    }

    const total = progress ? statted.filter(item => item.st?.isFile()).length : 0;
    progress?.(total - toUpdate.length, total);
    const pending = isFullScan && this.getMeta('notes_pending');
    if (toUpdate.length === 0 && toRemove.length === 0 && !pending) {
      if (anew) this.setMeta('notes_called_by', 'file, 2');
      return { scanned: statted.length, updated: 0, removed: 0, changes: [] };
    }

    const changes = [];
    let updated = 0;
    let removed = 0;
    let noteSetChanged = false;
    let resolveLinks = !this._linksResolved; // a link that was not there, a note that is called otherwise now, or the first time
    const renamed = []; // these notes, as they were and as they are

    // Another thread can have indexed a save since this worker took its snapshot.
    // Compare under the same write lock as the update, including on removal.
    const changedSince = (item) => {
      if (!progress) return false;
      const before = existingFiles.get(item.fileRel);
      const now = this._stmts.fileByPath.get(item.fileRel);
      return before?.mtime_ms !== now?.mtime_ms || before?.size !== now?.size;
    };
    if (toRemove.length > 0) {
      const liveCache = this._noteLinkCache && this._noteLinkCache.dataVersion === this._stmts.dataVersion.get().data_version ? this._noteLinkCache : null;
      try {
        this._runTx(() => {
          for (const item of toRemove) {
            if (changedSince(item)) continue;
            const old = this._stmts.getLinkedNoteByRel.get(item.rel);
            const id = old ? old.id : `note:${item.rel}`;
            if (old) renamed.push(old);
            this._stmts.deleteNoteLinksBySrc.run(id);
            this._stmts.deleteSearchByKey.run(`note-doc:${item.rel}`);
            this._stmts.deleteLinkedNoteByRel.run(item.rel);
            this._stmts.deleteFile.run(item.fileRel);
            if (liveCache) {
              this._removeSrcLinksFromCache(liveCache, id);
              this._removeNoteFromLinkCache(liveCache, id);
            }
            changes.push({ kind: 'note-doc', action: 'removed', id, relPath: item.rel });
            removed++;
            noteSetChanged = true;
          }
        });
      } catch (err) {
        this._noteLinkCache = null;
        throw err;
      }
    }

    const NOTE_BATCH = progress ? 64 : 24;
    const READ_CONC = progress ? 32 : 12;
    const coldEmptyNotes = isFullScan && !this.db.prepare('SELECT 1 FROM linked_notes LIMIT 1').get();
    for (let i = 0; i < toUpdate.length; i += NOTE_BATCH) {
      if (this.closed || !this.db) return { scanned: statted.length, updated, removed, changes };
      const batch = toUpdate.slice(i, i + NOTE_BATCH);
      const parsedBatch = (await mapConcurrent(batch, READ_CONC, async (item) => {
        const read = await safeReadText(item.abs, this.archiveDir, item.fileRel);
        if (read === UNREADABLE) return null;
        const raw = read || '';
        const parsed = parseLinkedNoteContent(item.rel, item.ext, raw, item.st.mtimeMs);
        return { item, parsed };
      })).filter(Boolean);
      if (this.closed || !this.db) return { scanned: statted.length, updated, removed, changes };

      const liveCache = this._noteLinkCache && this._noteLinkCache.dataVersion === this._stmts.dataVersion.get().data_version ? this._noteLinkCache : null;
      try {
        this._runTx(() => {
          for (const { item, parsed } of parsedBatch) {
            if (changedSince(item)) continue;
            const old = coldEmptyNotes ? null : this._stmts.getLinkedNoteByRel.get(item.rel);
            const existed = Boolean(old);
            if (!existed) noteSetChanged = true;
            else if (old.title !== sqlStr(parsed.title) || old.aliases_json !== JSON.stringify(parsed.aliases)) resolveLinks = true;
            if (old) renamed.push(old);
            const nextMeta = { id: parsed.id, rel_path: parsed.relPath, file_name: parsed.fileName, ext: parsed.ext, title: parsed.title, aliases_json: JSON.stringify(parsed.aliases) };
            if (!coldEmptyNotes) renamed.push(nextMeta);
            const led = coldEmptyNotes
              ? null
              : new Map(this._stmts.noteLinksBySrc.all(parsed.id).map((l) => [`${l.kind}\0${l.target_raw}`, l]));

            this._stmts.upsertLinkedNote.run(
              sqlStr(parsed.id),
              sqlStr(parsed.relPath),
              sqlStr(parsed.folder),
              sqlStr(parsed.fileName),
              sqlStr(parsed.ext),
              sqlStr(parsed.title),
              sqlStr(parsed.created),
              sqlStr(parsed.updated),
              sqlReal(item.st.mtimeMs),
              sqlInt(item.st.size),
              sqlInt(parsed.words),
              JSON.stringify(parsed.tags),
              JSON.stringify(parsed.aliases),
              JSON.stringify(parsed.headings),
              JSON.stringify(parsed.blocks),
              JSON.stringify(parsed.tasks),
              JSON.stringify(parsed.features),
              JSON.stringify(parsed.meta)
            );
            if (liveCache) {
              if (old) this._removeNoteFromLinkCache(liveCache, old.id);
              this._addNoteToLinkCache(liveCache, nextMeta);
              this._removeSrcLinksFromCache(liveCache, parsed.id);
            }

            if (!coldEmptyNotes) this._stmts.deleteNoteLinksBySrc.run(parsed.id);
            for (const lnk of parsed.rawLinks) {
              const before = lnk.external || !led ? null : led.get(`${sqlStr(lnk.kind)}\0${sqlStr(lnk.targetRaw)}`);
              if (!lnk.external && !before) resolveLinks = true;
              const ins = this._stmts.insertNoteLink.run(
                sqlStr(parsed.id),
                sqlStr(lnk.targetRaw),
                before?.target_id ?? null,
                sqlNullableStr(lnk.heading),
                sqlNullableStr(lnk.blockId),
                sqlNullableStr(lnk.alias),
                sqlStr(lnk.kind),
                sqlInt(lnk.line, 1),
                lnk.external ? 'external' : before?.status ?? 'unresolved'
              );
              if (liveCache && !lnk.external) {
                this._addLinkToCache(liveCache, Number(ins.lastInsertRowid), parsed.id, lnk.targetRaw);
              }
            }

            this._stmts.upsertSearch.run(
              `note-doc:${parsed.relPath}`,
              'note-doc',
              sqlStr(parsed.id),
              null,
              null,
              null,
              '',
              sqlStr(parsed.title),
              sqlStr(parsed.folder),
              sqlStr(parsed.updated),
              sqlStr(parsed.plainText)
            );

            this._stmts.upsertFile.run(item.fileRel, 'linked_note', sqlStr(parsed.id), sqlReal(item.st.mtimeMs), sqlInt(item.st.size));
            changes.push({
              kind: 'note-doc',
              action: existed ? 'updated' : 'added',
              id: parsed.id,
              relPath: parsed.relPath,
            });
            updated++;
          }
        });
      } catch (err) {
        this._noteLinkCache = null;
        throw err;
      }
      progress?.(total - toUpdate.length + i + batch.length, total);
      await yieldEventLoop();
    }

    if (this.closed || !this.db) return { scanned: statted.length, updated, removed, changes };
    if (resolveLinks || noteSetChanged) {
      this._runTx(() => {
        this._resolveAllNoteLinks(this._linksResolved && renamed.length <= FEW_NOTES ? renamed : null);
      });
      this._linksResolved = true;
    }
    if (anew) this.setMeta('notes_called_by', 'file, 2');
    if (pending && progress) this.setMeta('notes_pending', '');

    return { scanned: statted.length, updated, removed, changes };
  }

  // ---------- Query methods ----------

  getHealth() {
    this._ensureOpen();
    const db = this.db;
    const countOf = (table) => Number(db.prepare(`SELECT COUNT(*) AS c FROM ${table}`).get()?.c || 0);
    return {
      ok: true,
      archive: this.archiveDir,
      counts: {
        works: countOf('works'),
        texts: countOf('texts'),
        annotations: countOf('annotations'),
        manuscripts: countOf('manuscripts'),
        memory: countOf('memories'),
        notes: countOf('linked_notes'),
        summons: countOf('summons'),
      },
    };
  }

  getState() {
    this._ensureOpen();
    const row = this._stmts.getState.get();
    if (!row) return {};
    const parsed = parseCachedJson(row.data_json);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  }

  _hydrateLinkedNoteRow(row) {
    if (!row) return null;
    return {
      id: row.id,
      relPath: row.rel_path,
      folder: row.folder,
      fileName: row.file_name,
      ext: row.ext,
      title: row.title,
      created: row.created,
      updated: row.updated,
      mtimeMs: row.mtime_ms,
      size: row.size,
      words: row.words,
      tags: parseCachedJson(row.tags_json || '[]'),
      aliases: parseCachedJson(row.aliases_json || '[]'),
      headings: parseCachedJson(row.headings_json || '[]'),
      blocks: parseCachedJson(row.blocks_json || '[]'),
      tasks: parseCachedJson(row.tasks_json || '[]'),
      features: parseCachedJson(row.features_json || '{}'),
      meta: parseCachedJson(row.meta_json || '{}'),
    };
  }

  getLinkedNotes({ folder = null } = {}) {
    this._ensureOpen();
    const rows = folder !== null
      ? this.db.prepare('SELECT * FROM linked_notes WHERE folder = ? ORDER BY rel_path ASC').all(folder)
      : this.db.prepare('SELECT * FROM linked_notes ORDER BY rel_path ASC').all();
    return rows.map((r) => this._hydrateLinkedNoteRow(r));
  }

  getLinkedNoteById(id) {
    this._ensureOpen();
    const row = this.db.prepare('SELECT * FROM linked_notes WHERE id = ?').get(id);
    return this._hydrateLinkedNoteRow(row);
  }

  getNoteLinks(noteId) {
    this._ensureOpen();
    return this.db
      .prepare('SELECT src_id AS srcId, target_raw AS targetRaw, target_id AS targetId, heading, block_id AS blockId, alias, kind, line, status FROM note_links WHERE src_id = ? ORDER BY line ASC, id ASC')
      .all(noteId);
  }

  getNoteBacklinks(noteId) {
    this._ensureOpen();
    return this.db
      .prepare('SELECT src_id AS srcId, target_raw AS targetRaw, target_id AS targetId, heading, block_id AS blockId, alias, kind, line, status FROM note_links WHERE target_id = ? ORDER BY src_id ASC, line ASC')
      .all(noteId);
  }

  getWorkById(workId) {
    this._ensureOpen();
    const row = this._stmts.getWorkById.get(workId);
    if (!row) return null;
    const work = cachedBook(row.meta_json);
    const textIds = this.db
      .prepare('SELECT id FROM texts WHERE dir_name = ? ORDER BY seq ASC, file_name ASC')
      .all(row.dir_name)
      .map((r) => r.id);
    const annCount = Number(
      this.db.prepare('SELECT COUNT(*) AS c FROM annotations WHERE work_id = ?').get(work.id)?.c || 0
    );
    work.anchorTexts = textIds;
    work.annotationsInCorpus = annCount;
    work.annotationCount = annCount;
    const foundHeadings = this.getBookHeadings(work.id);
    if (foundHeadings.length > 0) work.foundHeadings = foundHeadings;
    return work;
  }

  _readChapterBlocksSync(textId, dirName, fileName) {
    const filePath = path.join(this.archiveDir, 'books', dirName, 'text', fileName);
    try {
      const raw = fs.readFileSync(filePath, 'utf8');
      const ch = JSON.parse(raw);
      return normalizeBlocksAndFootnotes(textId, ch.blocks, ch.footnotes);
    } catch {
      return { blocks: [], footnotes: [] };
    }
  }

  getTextById(textId) {
    this._ensureOpen();
    const row = this.db
      .prepare(
        `SELECT id, work_id, dir_name, file_name, seq, title, label, short, form, author, translator, source_json,
                words, chars, block_count, paragraphs, speeches, stanzas, lines, extra_json
         FROM texts WHERE id = ? ORDER BY dir_name ASC, seq ASC LIMIT 1`
      )
      .get(textId);
    if (!row) return null;

    const prevRow = this.db
      .prepare('SELECT id FROM texts WHERE dir_name = ? AND seq < ? ORDER BY seq DESC LIMIT 1')
      .get(row.dir_name, row.seq);
    const nextRow = this.db
      .prepare('SELECT id FROM texts WHERE dir_name = ? AND seq > ? ORDER BY seq ASC LIMIT 1')
      .get(row.dir_name, row.seq);
    const annRows = this.db
      .prepare('SELECT id, date, data_json FROM annotations WHERE text_id = ?')
      .all(textId);
    annRows.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : naturalSort(a.id, b.id)));
    const extra = row.extra_json && row.extra_json !== '{}' ? parseCachedJson(row.extra_json) : {};
    const { blocks, footnotes } = this._readChapterBlocksSync(row.id, row.dir_name, row.file_name);

    return {
      ...extra,
      id: row.id,
      workId: row.work_id,
      title: row.title,
      label: row.label,
      short: row.short,
      form: row.form,
      author: row.author,
      translator: row.translator,
      source: parseCachedJson(row.source_json),
      words: row.words,
      chars: row.chars,
      blockCount: row.block_count,
      paragraphs: row.paragraphs,
      speeches: row.speeches,
      stanzas: row.stanzas,
      lines: row.lines,
      blocks,
      footnotes,
      annotations: annRows.map((r) => {
        const a = parseCachedJson(r.data_json);
        if (a && !a.rev) a.rev = annotationRevision(a);
        return a;
      }),
      prevId: prevRow ? prevRow.id : null,
      nextId: nextRow ? nextRow.id : null,
    };
  }

  getTextsByIds(ids) {
    this._ensureOpen();
    if (!Array.isArray(ids) || ids.length === 0) return [];
    const out = [];
    for (const id of ids) {
      const t = this.getTextById(id);
      if (t) out.push(t);
    }
    return out;
  }

  getWorkTexts(workId, { includeBlocks = false } = {}) {
    this._ensureOpen();
    const wRow = this._stmts.getWorkById.get(workId);
    const rows = wRow
      ? this.db
          .prepare(
            `SELECT id, work_id, dir_name, file_name, title, label, short, form, author, translator, source_json,
                    words, chars, block_count, paragraphs, speeches, stanzas, lines, extra_json
             FROM texts WHERE dir_name = ? ORDER BY seq ASC, file_name ASC`
          )
          .all(wRow.dir_name)
      : this.db
          .prepare(
            `SELECT id, work_id, dir_name, file_name, title, label, short, form, author, translator, source_json,
                    words, chars, block_count, paragraphs, speeches, stanzas, lines, extra_json
             FROM texts WHERE work_id = ? ORDER BY dir_name ASC, seq ASC, file_name ASC`
          )
          .all(workId);

    const sourceCache = new Map();
    const parseSource = (s) => {
      let val = sourceCache.get(s);
      if (val === undefined) { val = parseCachedJson(s); sourceCache.set(s, val); }
      return val;
    };
    return rows.map((row) => {
      const extra = row.extra_json && row.extra_json !== '{}' ? parseCachedJson(row.extra_json) : {};
      const body = includeBlocks
        ? this._readChapterBlocksSync(row.id, row.dir_name, row.file_name)
        : { blocks: [], footnotes: [] };
      return {
        ...extra,
        id: row.id,
        workId: row.work_id,
        title: row.title,
        label: row.label,
        short: row.short,
        form: row.form,
        author: row.author,
        translator: row.translator,
        source: parseSource(row.source_json),
        words: row.words,
        chars: row.chars,
        blockCount: row.block_count,
        paragraphs: row.paragraphs,
        speeches: row.speeches,
        stanzas: row.stanzas,
        lines: row.lines,
        blocks: body.blocks,
        footnotes: body.footnotes,
        ...(includeBlocks ? {} : { _blocksLoaded: false }),
      };
    });
  }

  loadArchiveData({ includeBlocks = true, includeTexts = true } = {}) {
    this._ensureOpen();
    const db = this.db;

    // 1. Works (sorted by dir_name naturalSort; keyed by dir_name so duplicate workIds both appear)
    const workRows = db.prepare('SELECT dir_name, id, meta_json FROM works').all();
    workRows.sort((a, b) => naturalSort(a.dir_name, b.dir_name));

    const works = [];
    const workByDir = new Map();
    const worksById = new Map();
    const dirOrder = new Map();
    for (let i = 0; i < workRows.length; i++) {
      const w = cachedBook(workRows[i].meta_json);
      w.anchorTexts = [];
      w.chapterCount = 0;
      w.annotationsInCorpus = 0;
      w.annotationCount = 0;
      works.push(w);
      workByDir.set(workRows[i].dir_name, w);
      dirOrder.set(workRows[i].dir_name, i);
      let list = worksById.get(w.id);
      if (!list) { list = []; worksById.set(w.id, list); }
      list.push(w);
    }

    // Attach cached discovered headings (for books with synthetic page-range or single-entry contents).
    for (const hRow of this._stmts.allBookHeadings.all()) {
      const w = workByDir.get(hRow.dir_name);
      if (!w) continue;
      const parsed = parseCachedJson(hRow.headings_json);
      if (Array.isArray(parsed) && parsed.length > 0) w.foundHeadings = parsed;
    }

    // 2. Texts (full chapter list OR fast per-work count + essential chapter records when includeTexts=false)
    let texts;
    let totalTextCount = 0;
    let totalTextWords = 0;
    let totalTextBlocks = 0;
    const essentialTextIds = !includeTexts ? new Set() : null;
    if (!includeTexts) {
      const countRows = db
        .prepare('SELECT dir_name, COUNT(*) AS c, COALESCE(SUM(words), 0) AS w, COALESCE(SUM(block_count), 0) AS b FROM texts GROUP BY dir_name')
        .all();
      const firstRows = db
        .prepare('SELECT dir_name, id FROM texts WHERE seq = 0')
        .all();
      const firstByDir = new Map();
      for (const r of firstRows) firstByDir.set(r.dir_name, r.id);
      for (const r of countRows) {
        const c = Number(r.c) || 0;
        totalTextCount += c;
        totalTextWords += Number(r.w) || 0;
        totalTextBlocks += Number(r.b) || 0;
        const w = workByDir.get(r.dir_name);
        if (w) {
          w.chapterCount = c;
          const firstId = w.startTextId || firstByDir.get(r.dir_name) || null;
          if (firstId) {
            w.anchorTexts = [firstId];
            essentialTextIds.add(firstId);
          }
        }
      }
      texts = [];
    } else {
      const textRows = db
        .prepare(
          `SELECT dir_name, file_name, id, work_id, seq, title, label, short, form, author, translator, source_json,
                  words, chars, block_count, paragraphs, speeches, stanzas, lines, extra_json
           FROM texts`
        )
        .all();
      textRows.sort((a, b) => {
        const da = dirOrder.get(a.dir_name) ?? 1e9;
        const dbIdx = dirOrder.get(b.dir_name) ?? 1e9;
        if (da !== dbIdx) return da - dbIdx;
        return a.seq - b.seq;
      });

      const sourceCache = new Map();
      texts = new Array(textRows.length);
      totalTextCount = textRows.length;
      for (let i = 0; i < textRows.length; i++) {
        const r = textRows[i];
        totalTextWords += Number(r.words) || 0;
        totalTextBlocks += Number(r.block_count) || 0;
        let src = sourceCache.get(r.source_json);
        if (src === undefined) {
          src = parseCachedJson(r.source_json);
          sourceCache.set(r.source_json, src);
        }
        const extra = r.extra_json && r.extra_json !== '{}' ? parseCachedJson(r.extra_json) : null;
        const body = includeBlocks
          ? this._readChapterBlocksSync(r.id, r.dir_name, r.file_name)
          : null;
        const obj = {
          ...(extra || {}),
          id: r.id,
          workId: r.work_id,
          title: r.title,
          label: r.label,
          short: r.short,
          form: r.form,
          author: r.author,
          translator: r.translator,
          source: src,
          words: r.words,
          chars: r.chars,
          blockCount: r.block_count,
          paragraphs: r.paragraphs,
          speeches: r.speeches,
          stanzas: r.stanzas,
          lines: r.lines,
          blocks: body ? body.blocks : [],
          footnotes: body ? body.footnotes : [],
          ...(includeBlocks ? {} : { _blocksLoaded: false }),
        };
        texts[i] = obj;
        const w = workByDir.get(r.dir_name);
        if (w) {
          w.anchorTexts.push(r.id);
          w.chapterCount += 1;
        }
      }
    }

    // The light corpus only loads the opening text. Books whose contents list omits,
    // reorders, or miscounts any chapter still need the Reader's exact chapter list.
    // Chapters already present in the contents tree with matching length are referenced
    // by index rather than duplicated; headings for chapters outside the contents load
    // on demand when the book's own page is opened.
    const chaptersByDir = new Map();
    if (totalTextCount > 0) {
      const allChapterRows = db
        .prepare('SELECT dir_name, id, chars, paragraphs, speeches, stanzas, lines, extra_json FROM texts ORDER BY dir_name ASC, seq ASC, file_name ASC')
        .all();
      for (const r of allChapterRows) {
        let arr = chaptersByDir.get(r.dir_name);
        if (!arr) { arr = []; chaptersByDir.set(r.dir_name, arr); }
        arr.push(r);
      }
    }
    for (const [dir, w] of workByDir) {
      if (!w.chapterCount) continue;
      const rows = chaptersByDir.get(dir) || [];
      const flatToc = [];
      const tocIdx = new Map();
      const walk = (list) => {
        for (const t of list || []) {
          if (!t) continue;
          if (t.textId && !tocIdx.has(t.textId)) {
            tocIdx.set(t.textId, flatToc.length);
            flatToc.push(t);
          }
          if (Array.isArray(t.children) && t.children.length) walk(t.children);
        }
      };
      walk(w.toc);
      const matchesToc = flatToc.length === rows.length &&
        rows.every((r, i) => flatToc[i].textId === r.id && (Number(flatToc[i].chars) || 0) === (Number(r.chars) || 0));
      if (!matchesToc) {
        w.pageChapters = rows.map(t => {
          const idx = tocIdx.get(t.id);
          if (idx !== undefined && (Number(flatToc[idx].chars) || 0) === (Number(t.chars) || 0)) return idx;
          return [t.id, t.chars];
        });
      }
      w.pageShape = rows.map(t => {
        const ex = t.extra_json && t.extra_json !== '{}' ? parseCachedJson(t.extra_json) : null;
        if (Array.isArray(ex?.ps)) return ex.ps;
        const fb = [Number(t.chars) || 0, (Number(t.paragraphs) || 0) + (Number(t.speeches) || 0), Number(t.stanzas) || 0, Number(t.lines) || 0];
        while (fb.length > 2 && fb[fb.length - 1] === 0) fb.pop();
        return fb;
      });
    }

    // 3. Annotations (assign fallback a-001.. ids in file naturalSort + row seq order, then sort by date/id)
    const annRows = db.prepare('SELECT file_name, seq, has_explicit_id, data_json FROM annotations').all();
    annRows.sort((a, b) => naturalSort(a.file_name, b.file_name) || a.seq - b.seq);
    const annotations = new Array(annRows.length);
    for (let i = 0; i < annRows.length; i++) {
      const a = parseCachedJson(annRows[i].data_json);
      if (!annRows[i].has_explicit_id || !a.id) {
        a.id = `a-${String(i + 1).padStart(3, '0')}`;
        a.rev = annotationRevision(a);
      } else if (!a.rev) {
        a.rev = annotationRevision(a);
      }
      annotations[i] = a;
      const wList = worksById.get(a.workId);
      if (wList) {
        for (const w of wList) {
          w.annotationsInCorpus += 1;
          w.annotationCount += 1;
        }
      }
    }
    annotations.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : naturalSort(a.id, b.id)));

    // 4. Manuscripts + chapters (keyed by dir_name)
    const msRows = db.prepare('SELECT dir_name, id, data_json FROM manuscripts').all();
    msRows.sort((a, b) => naturalSort(a.dir_name, b.dir_name));
    const chRows = db
      .prepare('SELECT dir_name, seq, data_json FROM manuscript_chapters ORDER BY dir_name ASC, seq ASC')
      .all();
    const chByDir = new Map();
    for (const r of chRows) {
      let arr = chByDir.get(r.dir_name);
      if (!arr) {
        arr = [];
        chByDir.set(r.dir_name, arr);
      }
      arr.push(parseCachedJson(r.data_json));
    }
    const manuscripts = msRows.map((r) => {
      const m = cachedManuscript(r.data_json);
      m.chapters = chByDir.get(r.dir_name) || [];
      return m;
    });

    // 5. Memories (deterministic dedup in rel_path naturalSort order)
    const memories = memoryEntries(db).map(({ m }) => m);
    memories.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : naturalSort(a.id, b.id)));

    // 6. Agent memory
    const agentMemory = {};
    for (const aid of AGENT_IDS) {
      agentMemory[aid] = { understanding: [], interpretations: [], hypotheses: [], research: [] };
    }
    const amRows = db
      .prepare('SELECT agent_id, file_name, seq, bucket, data_json FROM agent_memory')
      .all();
    amRows.sort((a, b) => naturalSort(a.file_name, b.file_name) || a.seq - b.seq);
    for (const r of amRows) {
      if (agentMemory[r.agent_id] && agentMemory[r.agent_id][r.bucket]) {
        agentMemory[r.agent_id][r.bucket].push(cachedAgentWork(r.data_json));
      }
    }

    // 7. Summons
    const sumRows = db.prepare('SELECT id, date, data_json FROM summons').all();
    sumRows.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : naturalSort(a.id, b.id)));
    const summons = sumRows.map((r) => nowOrNever(this.archiveDir, cachedQuestion(r.data_json)));

    // 8. State
    const state = this.getState();

    // When texts are omitted (lean mode), still verify any saved default text id and include
    // lightweight chapter metadata for each book's first chapter, default text, and any chapter
    // referenced by annotations, summons, or agent memory so A.label(ref) never shows raw ids.
    let verifiedLastText = null;
    if (!includeTexts) {
      if (state && typeof state === 'object') {
        const stDef = state.defaults && typeof state.defaults === 'object' ? state.defaults : {};
        for (const cand of [state.lastText, stDef.text, state['last.reader']]) {
          if (typeof cand === 'string' && cand) {
            const hit = db.prepare('SELECT id FROM texts WHERE id = ? LIMIT 1').get(cand);
            if (hit) {
              verifiedLastText = hit.id;
              essentialTextIds.add(hit.id);
              break;
            }
          }
        }
      }
      const addRefTextId = (ref) => {
        if (typeof ref !== 'string' || !ref) return;
        const colon = ref.lastIndexOf(':');
        const tid = colon > 0 ? ref.slice(0, colon) : ref;
        if (tid.startsWith('t-')) essentialTextIds.add(tid);
      };
      for (const a of annotations) {
        if (a.textId) essentialTextIds.add(a.textId);
        addRefTextId(a.target);
        for (const l of a.links || []) addRefTextId(l);
      }
      for (const s of summons) {
        if (s.anchor && s.anchor.ref) addRefTextId(s.anchor.ref);
        if (s.residue && Array.isArray(s.residue.crossrefs)) {
          for (const c of s.residue.crossrefs) {
            addRefTextId(c.from);
            addRefTextId(c.to);
          }
        }
      }
      for (const aid of AGENT_IDS) {
        const mem = agentMemory[aid] || {};
        for (const x of mem.interpretations || []) addRefTextId(x.target);
        for (const x of mem.hypotheses || []) {
          for (const ev of x.evidence || []) addRefTextId(ev.ref);
        }
        for (const x of mem.research || []) {
          for (const sr of x.sources || []) addRefTextId(sr.ref);
        }
      }

      if (essentialTextIds.size > 0) {
        const idsArr = [...essentialTextIds];
        const fetched = [];
        const seenIds = new Set();
        const CHUNK = 400;
        for (let i = 0; i < idsArr.length; i += CHUNK) {
          const slice = idsArr.slice(i, i + CHUNK);
          const ph = slice.map(() => '?').join(',');
          const rows = db
            .prepare(
              `SELECT dir_name, seq, id, work_id, title, label, short, form, words, chars, block_count
               FROM texts WHERE id IN (${ph})`
            )
            .all(...slice);
          for (const r of rows) {
            if (seenIds.has(r.id)) continue;
            seenIds.add(r.id);
            fetched.push(r);
          }
        }
        fetched.sort((a, b) => {
          const da = dirOrder.get(a.dir_name) ?? 1e9;
          const dbIdx = dirOrder.get(b.dir_name) ?? 1e9;
          if (da !== dbIdx) return da - dbIdx;
          return a.seq - b.seq;
        });
        texts = fetched.map((r) => ({
          id: r.id,
          workId: r.work_id,
          title: r.title,
          label: r.label,
          short: r.short,
          form: r.form,
          words: r.words,
          chars: r.chars,
          blockCount: r.block_count,
          blocks: [],
          footnotes: [],
          _blocksLoaded: false,
        }));
      }
    }

    return {
      works,
      texts,
      totalTextCount,
      totalTextWords,
      totalTextBlocks,
      verifiedLastText,
      annotations,
      manuscripts,
      memories,
      agentMemory,
      summons,
      state,
      indexing: this.getIndexingState(),
    };
  }

  async _readChapterBlocksAsync(textId, dirName, fileName) {
    const filePath = path.join(this.archiveDir, 'books', dirName, 'text', fileName);
    try {
      const raw = await fsp.readFile(filePath, 'utf8');
      const ch = JSON.parse(raw);
      return normalizeBlocksAndFootnotes(textId, ch.blocks, ch.footnotes);
    } catch {
      return { blocks: [], footnotes: [] };
    }
  }

  /**
   * Non-blocking async variant of `loadArchiveData`: when `includeBlocks` is true, reads
   * chapter JSON files asynchronously in parallel batches and yields between batches so
   * full corpus serialization never freezes the event loop with synchronous `readFileSync`.
   */
  async loadArchiveDataAsync({ includeBlocks = true, includeTexts = true } = {}) {
    if (!includeBlocks) {
      return this.loadArchiveData({ includeBlocks: false, includeTexts });
    }
    const base = this.loadArchiveData({ includeBlocks: false, includeTexts: true });
    if (!base.texts || base.texts.length === 0) return base;

    const dirFileById = new Map();
    for (const r of this.db.prepare('SELECT id, dir_name, file_name FROM texts ORDER BY dir_name ASC, seq ASC').all()) {
      if (!dirFileById.has(r.id)) dirFileById.set(r.id, r);
    }

    for (let i = 0; i < base.texts.length; i += ASYNC_BLOCK_READ_BATCH) {
      if (this.closed || !this.db) break;
      const slice = base.texts.slice(i, i + ASYNC_BLOCK_READ_BATCH);
      await Promise.all(
        slice.map(async (t) => {
          const loc = dirFileById.get(t.id);
          if (!loc) return;
          const body = await this._readChapterBlocksAsync(t.id, loc.dir_name, loc.file_name);
          t.blocks = body.blocks;
          t.footnotes = body.footnotes;
          delete t._blocksLoaded;
        })
      );
      await yieldEventLoop();
    }
    return base;
  }

  getBookHeadings(workId) {
    this._ensureOpen();
    if (!workId) return [];
    const row = this._stmts.getBookHeadingsByWork.get(workId);
    if (!row?.headings_json) return [];
    try {
      const parsed = parseCachedJson(row.headings_json);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  /**
   * Accent- and case-insensitive chapter title lookup for Go to (`GET /api/texts?q=&limit=40`).
   * Matches when every query word appears across work title, work short name, chapter title, or chapter short name.
   * Chapters named by one of the words come before those whose book alone is.
   */
  searchTextsByName(rawQuery, { limit = 40 } = {}) {
    this._ensureOpen();
    const norm = (s) =>
      apart(bare(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase());
    const words = norm(rawQuery).trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) return [];
    const cap = Math.max(1, Math.min(100, Number(limit) || 40));

    const rev = this.getRevision();
    if (!this._chapterNameCache || this._chapterNameCache.revision !== rev) {
      const worksByDir = new Map();
      for (const w of this.db.prepare('SELECT dir_name, title, short FROM works').all()) {
        worksByDir.set(w.dir_name, `${w.title || ''} ${w.short || ''}`);
      }
      const headingsByDir = new Map();
      for (const hr of this._stmts.allBookHeadings.all()) {
        try {
          const parsed = parseCachedJson(hr.headings_json);
          if (Array.isArray(parsed) && parsed.length > 0) headingsByDir.set(hr.dir_name, { workId: hr.work_id, headings: parsed });
        } catch {}
      }
      const rows = this.db
        .prepare('SELECT dir_name, seq, id, work_id, title, short FROM texts ORDER BY dir_name ASC, seq ASC')
        .all();
      const seen = new Set();
      const addedHeadingDirs = new Set();
      const entries = [];
      for (const r of rows) {
        if (headingsByDir.has(r.dir_name)) {
          if (!addedHeadingDirs.has(r.dir_name)) {
            addedHeadingDirs.add(r.dir_name);
            const { workId, headings } = headingsByDir.get(r.dir_name);
            const wStr = worksByDir.get(r.dir_name) || '';
            for (const hd of headings) {
              const title = displayHeadingTitle(hd.title || '');
              entries.push({
                id: hd.textId,
                blockId: hd.blockId,
                workId,
                title,
                short: title,
                frac: hd.frac,
                ...(hd.page != null ? { page: hd.page } : {}),
                ...(hd.pageLabel ? { pageLabel: hd.pageLabel } : {}),
                haystack: norm(`${wStr} ${title}`),
                own: norm(title),
              });
            }
          }
          continue;
        }
        if (seen.has(r.id)) continue;
        seen.add(r.id);
        const wStr = worksByDir.get(r.dir_name) || '';
        entries.push({
          id: r.id,
          workId: r.work_id,
          title: r.title,
          short: r.short,
          haystack: norm(`${wStr} ${r.title || ''} ${r.short || ''}`),
          own: norm(`${r.title || ''} ${String(r.short || '').split(' · ').at(-1)}`),
        });
      }
      this._chapterNameCache = { revision: rev, entries };
    }

    const out = [];
    const others = [];
    const entries = this._chapterNameCache.entries;
    for (let i = 0; i < entries.length && out.length < cap; i++) {
      const e = entries[i];
      let ok = true;
      for (let w = 0; w < words.length; w++) {
        if (!e.haystack.includes(words[w])) {
          ok = false;
          break;
        }
      }
      if (ok) {
        const list = words.some((w) => e.own.includes(w)) ? out : others;
        if (list.length < cap) {
          list.push({
            id: e.id,
            workId: e.workId,
            title: e.title,
            short: e.short,
            ...(e.blockId ? { blockId: e.blockId } : {}),
            ...(e.frac != null ? { frac: e.frac } : {}),
            ...(e.page != null ? { page: e.page } : {}),
            ...(e.pageLabel ? { pageLabel: e.pageLabel } : {}),
          });
        }
      }
    }
    return out.concat(others).slice(0, cap);
  }

  // ---------- File Watcher ----------

  startWatching() {
    if (this.watching || this.closed) return;
    if (!fs.existsSync(this.archiveDir)) return;

    const onFsEvent = (eventType, filename) => {
      if (this.closed) return;
      if (filename && eventType === 'change' && this._wasOnlyOpened(toPosixRel(String(filename)))) return;
      invalidateSyncCache(this.archiveDir);
      if (!filename) {
        this.emit('notes-or-rules');
        if (this._coldIndexing.active) {
          // Watcher buffer overflow while worker reads books/: only mark editable non-book scopes dirty.
          for (const scope of ['notes', 'manuscripts', 'memory/yours', 'memory/agents', 'summons', 'state.json']) {
            this._watchDirtyPaths.add(scope);
          }
        } else {
          this._watchNeedsFullScan = true;
        }
      } else {
        const rel = toPosixRel(String(filename));
        if (isIgnoredWatchPath(rel)) return;
        if (rel === 'privacy/exclusions.json' || rel.startsWith('memory/notes/')) this.emit('notes-or-rules', rel);
        if (this._coldIndexing.active && (rel === 'books' || rel.startsWith('books/'))) return;
        this._watchDirtyPaths.add(rel);
      }
      this._scheduleWatchSync();
    };

    const rescanAll = () => {
      this.emit('notes-or-rules');
      if (this._coldIndexing.active) {
        for (const scope of ['notes', 'manuscripts', 'memory/yours', 'memory/agents', 'summons', 'state.json']) {
          this._watchDirtyPaths.add(scope);
        }
      } else {
        this._watchNeedsFullScan = true;
      }
      this._scheduleWatchSync();
    };

    const onWatchError = (w) => {
      if (this.closed) return;
      try { w.close(); } catch {}
      this._watchers = this._watchers.filter((x) => x !== w);
      this.watching = this._watchers.length > 0;
      rescanAll();
      if (!this._watchRestartTimer && !this.closed) {
        this._watchRestartTimer = setTimeout(() => {
          this._watchRestartTimer = null;
          if (this.closed) return;
          this.stopWatching();
          this.startWatching();
          // Nobody was watching since the error: scan once more for files written in that gap.
          rescanAll();
        }, 500);
        if (typeof this._watchRestartTimer.unref === 'function') {
          this._watchRestartTimer.unref();
        }
      }
    };

    try {
      const w = watchTree(this.archiveDir, onFsEvent, { skip: (rel) => isIgnoredWatchPath(toPosixRel(rel)) });
      w.on('error', () => onWatchError(w));
      this._watchers.push(w);
      this.watching = true;
    } catch {
      const dirsToWatch = [
        '',
        'books',
        'notes',
        'manuscripts',
        'memory/yours',
        'memory/her',
        'memory/notes',
        'memory/agents/claude',
        'memory/agents/codex',
        'memory/agents/antigravity',
        'summons',
      ];
      for (const sub of dirsToWatch) {
        const target = sub ? path.join(this.archiveDir, sub) : this.archiveDir;
        if (!fs.existsSync(target)) continue;
        try {
          const w = watchFolder(target, { persistent: false }, (eventType, fn) => {
            if (this.closed) return;
            if (fn && eventType === 'change' && this._wasOnlyOpened(toPosixRel(sub ? `${sub}/${fn}` : String(fn)))) return;
            if (sub === 'memory/notes' || !fn || fn === 'privacy') this.emit('notes-or-rules');
            if (!fn) {
              if (this._coldIndexing.active || this._incoming) {
                if (sub === 'books' && this._coldIndexing.active) return;
                if (sub) this._watchDirtyPaths.add(sub);
              } else {
                this._watchNeedsFullScan = true;
              }
            } else {
              const rel = toPosixRel(sub ? `${sub}/${fn}` : String(fn));
              if (isIgnoredWatchPath(rel)) return;
              if (this._coldIndexing.active && (rel === 'books' || rel.startsWith('books/'))) return;
              this._watchDirtyPaths.add(rel);
            }
            this._scheduleWatchSync();
          });
          w.on('error', () => onWatchError(w));
          this._watchers.push(w);
        } catch {}
      }
      this.watching = this._watchers.length > 0;
    }
  }

  /**
   * Windows reports a file or a folder as changed when it was only opened, because the time of its last
   * use moves. If the index already holds the file as it is on disk, there is nothing to look at; what
   * really happens inside a folder is reported under its own name.
   */
  _wasOnlyOpened(rel) {
    if (!this.db || rel.startsWith(`${INDEX_DIR_NAME}/`)) return false;
    try {
      const stat = fs.statSync(path.join(this.archiveDir, ...rel.split('/')));
      if (stat.isDirectory()) return process.platform === 'win32';
      return isSameStat(stat, this._stmts.fileByPath.get(rel)) && !detectCloudPlaceholder(rel, stat);
    } catch {
      return false;
    }
  }

  /** Whether a request that has just begun may be writing `wp`, or anything when that is not said. `untold`: one that will not say what. */
  _isLeftToRequest(wp = null, { untold = false } = {}) {
    const now = Date.now();
    return this._recentMutations.some(({ scopes, said, until }) => until > now && !(untold && said) && (!wp || !scopes || scopes.some((sp) =>
      wp === sp ||
      wp.startsWith(`${sp}/`) ||
      sp.startsWith(`${wp}/`) ||
      (sp === 'books:meta' && (wp === 'books' || wp.startsWith('books/')))
    )));
  }

  /** Whether a request that has been running for long brings `wp`: the watcher takes such files in, and nobody waits for all of them. */
  _isBrought(wp) {
    if (this._incoming && (wp === 'memory/notes' || wp.startsWith('memory/notes/'))) return true;
    if (!this.watching || this._pendingMutationScopes.size === 0 || this._isLeftToRequest(wp)) return false;
    return [...this._pendingMutationScopes.keys()].some((sp) => wp === sp || wp.startsWith(`${sp}/`));
  }

  _scheduleWatchSync() {
    if (this._watchTimer) clearTimeout(this._watchTimer);
    const isIncomingNote = (wp) => Boolean(this._incoming && (wp === 'memory/notes' || wp.startsWith('memory/notes/')));
    this._watchTimer = setTimeout(() => {
      this._watchTimer = null;
      if (this.closed) return;
      if (this._watchNeedsFullScan && (this._isLeftToRequest() || this._incoming)) {
        if (!this._incoming) this._scheduleWatchSync();
        return;
      }
      if ((this._hasPendingMutations() || this._incoming) && !this._watchNeedsFullScan) {
        // Flush any dirty watcher paths outside active mutation scopes right away so long-running
        // requests (like /api/summon or /api/arrange) never silence unrelated SSE events.
        if (this._bringing) return; // it goes on when these are in
        const readyPaths = [];
        for (const wp of [...this._watchDirtyPaths]) {
          if (isIncomingNote(wp)) continue;
          if (readyPaths.length < BROUGHT_AT_ONCE && !this._isLeftToRequest(wp)) {
            readyPaths.push(wp);
            this._watchDirtyPaths.delete(wp);
          }
        }
        if (readyPaths.length > 0) {
          this._bringing = true;
          this.sync({ dirtyPaths: new Set(readyPaths), clientId: null }).catch((err) => {
            if (!this.closed && this.listenerCount('error') > 0) this.emit('error', err);
          }).finally(() => {
            this._bringing = false;
            if (!this.closed && [...this._watchDirtyPaths].some((wp) => !isIncomingNote(wp))) this._scheduleWatchSync();
          });
        } else if ([...this._watchDirtyPaths].some((wp) => !isIncomingNote(wp))) {
          this._scheduleWatchSync();
        }
        return;
      }
      this.sync().catch((err) => {
        if (!this.closed && this.listenerCount('error') > 0) this.emit('error', err);
      });
    }, WATCH_DEBOUNCE_MS);
    if (typeof this._watchTimer.unref === 'function') {
      this._watchTimer.unref();
    }
  }

  stopWatching() {
    if (this._watchTimer) {
      clearTimeout(this._watchTimer);
      this._watchTimer = null;
    }
    if (this._watchRestartTimer) {
      clearTimeout(this._watchRestartTimer);
      this._watchRestartTimer = null;
    }
    for (const w of this._watchers) {
      try { w.close(); } catch {}
    }
    this._watchers = [];
    this.watching = false;
  }

  close({ skipCheckpoint = false } = {}) {
    if (this.closed) return;
    this.closed = true;
    this._cancelFolderList?.();
    this._noteLinkCache = null;
    this._coldIndexing.active = false;
    if (this._warmBgTimer) {
      clearTimeout(this._warmBgTimer);
      this._warmBgTimer = null;
    }
    if (this._coldWorker) {
      const w = this._coldWorker;
      this._coldWorker = null;
      try { w.postMessage({ type: 'stop' }); } catch {}
      try { w.terminate(); } catch {}
    }
    this.stopWatching();
    if (this.db) {
      try {
        if (!this.inMemory && !skipCheckpoint) {
          this.db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
        }
      } catch {}
      try {
        this.db.close();
      } catch {}
      this.db = null;
      this._stmts = null;
    }
  }
}

// ---------- Active index registry ----------

const activeRegistry = new Map();

export function retainArchiveIndex(archiveDir, { watch = false } = {}) {
  const key = path.resolve(archiveDir);
  let entry = activeRegistry.get(key);
  if (!entry || entry.index.closed) {
    const index = new ArchiveIndex(key).open();
    entry = { index, refs: 0 };
    activeRegistry.set(key, entry);
  }
  entry.refs += 1;
  if (watch && !entry.index.watching) {
    entry.index.startWatching();
  }
  return entry.index;
}

export function releaseArchiveIndex(archiveDir) {
  const key = path.resolve(archiveDir);
  const entry = activeRegistry.get(key);
  if (!entry) return;
  entry.refs -= 1;
  if (entry.refs <= 0) {
    activeRegistry.delete(key);
    entry.index.close();
  }
}

export function getActiveArchiveIndex(archiveDir) {
  const key = path.resolve(archiveDir);
  const entry = activeRegistry.get(key);
  if (!entry || entry.index.closed) return null;
  return entry.index;
}

export async function withArchiveIndex(archiveDir, fn) {
  const key = path.resolve(archiveDir);
  const existing = getActiveArchiveIndex(key);
  if (existing) {
    try {
      return await fn(existing);
    } catch (err) {
      if (!existing.closed && isCorruptDbError(err)) {
        existing._recoverFromCorruption();
        await existing.sync({ force: true });
        return await fn(existing);
      }
      throw err;
    }
  }
  const temp = new ArchiveIndex(key).open();
  try {
    try {
      return await fn(temp);
    } catch (err) {
      if (!temp.closed && isCorruptDbError(err)) {
        temp._recoverFromCorruption();
        await temp.sync({ force: true });
        return await fn(temp);
      }
      throw err;
    }
  } finally {
    temp.close();
  }
}

export function closeArchiveIndex(archiveDir) {
  const key = path.resolve(archiveDir);
  const entry = activeRegistry.get(key);
  if (entry) {
    activeRegistry.delete(key);
    entry.index.close();
  }
}

export function closeAllArchiveIndexes() {
  for (const [, entry] of activeRegistry) {
    entry.index.close();
  }
  activeRegistry.clear();
}

export function beginArchiveMutation(archiveDir, dirtyRelPaths = null, opts = {}) {
  const idx = getActiveArchiveIndex(archiveDir);
  if (idx) idx.beginMutation(dirtyRelPaths, opts);
}

export async function flushArchiveWatchChanges(archiveDir) {
  const idx = getActiveArchiveIndex(archiveDir);
  if (!idx) return null;
  return idx.flushWatchChanges();
}

/** Tells the windows of files that a request wrote and the index does not hold. */
export async function tellOfFiles(archiveDir, files) {
  await getActiveArchiveIndex(archiveDir)?.tellOf(files);
}

export async function endArchiveMutation(archiveDir, dirtyRelPaths = null, opts = {}) {
  const idx = getActiveArchiveIndex(archiveDir);
  if (!idx) return null;
  return idx.finishMutation(dirtyRelPaths, opts);
}

export async function notifyArchiveChanged(archiveDir, dirtyRelPaths = null, opts = {}) {
  const idx = getActiveArchiveIndex(archiveDir);
  if (!idx) return null;
  const effectiveClientId = opts.clientId !== undefined ? opts.clientId : askedBy();
  if (dirtyRelPaths && dirtyRelPaths.length > 0) {
    return idx.sync({ dirtyPaths: new Set(dirtyRelPaths.map(toPosixRel)), clientId: effectiveClientId || null });
  }
  if (idx._coldIndexing.active) {
    return idx.sync({
      dirtyPaths: new Set(['books:meta', 'notes', 'manuscripts', 'memory', 'summons', 'state.json']),
      clientId: effectiveClientId || null,
    });
  }
  return idx.sync({ force: true, clientId: effectiveClientId || null });
}
