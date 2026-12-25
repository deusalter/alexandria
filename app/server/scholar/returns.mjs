import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  atomicWriteFile,
  ensureDir,
  readJsonIfExists,
  safeResolve,
  todayIso,
} from '../fs-atomic.mjs';
import { extractContentTokens } from '../connections/text-utils.mjs';
import { answersIn } from './answers.mjs';
import { markUids } from '../sync/merge.mjs';
import { parseConflictFilename } from '../sync/names.mjs';
import { createMemoryEntry, getState } from '../writes.mjs';
import {
  createResearchNote,
  getResearchNote,
  listProjects,
  listResearchNotes,
} from './notes.mjs';
import {
  assertObject,
  assertSafeId,
  httpError,
  isSafeId,
  naturalSort,
  safeReadDir,
  withArchiveLock,
} from './util.mjs';

const DAY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_LIMIT = 3;
const MAX_LIMIT = 5;
const MOST_IN_A_CHAPTER = 2;
const DEFAULT_UNSEEN_DAYS = 14;
const PASSIVE_COOLDOWN_DAYS = 7;
const KEEP_REST_SCHEDULE_DAYS = [45, 60, 90, 120];
const ANSWER_REST_DAYS = 45;

const ALLOWED_ACTIONS = new Set(['keep', 'let-go', 'answer', 'restore']);
const ALLOWED_SURFACES = new Set(['today', 'chapter']);
const ALLOWED_RELATIONS = new Set(['supports', 'contradicts', 'context', 'question']);

// ---------------------------------------------------------------------------
// One-line swappable thought-comparison hook
// ---------------------------------------------------------------------------

/**
 * Default lexical matcher using connections/text-utils.mjs stopwords & stemmer.
 * Returns { matched, weight, sharedWords }. `weight` stays internal for ordering
 * and is never exposed as a user-facing score.
 */
function matchBySharedRareWords(anchorText, candidateText, corpusStats = null) {
  const anchor = extractTokenProfile(anchorText);
  const cand = extractTokenProfile(candidateText);
  if (anchor.stems.size === 0 || cand.stems.size === 0) {
    return { matched: false, weight: 0, sharedWords: [] };
  }

  const totalDocs = Math.max(1, Number(corpusStats?.totalDocs || 1));
  const stemDf = corpusStats?.stemDf instanceof Map ? corpusStats.stemDf : null;

  const shared = [];
  for (const stem of cand.stems) {
    if (!anchor.stems.has(stem)) continue;
    const df = stemDf ? (stemDf.get(stem) || 1) : 1;
    // Skip ubiquitous words when the archive is large enough for document frequency to be meaningful.
    if (totalDocs >= 8 && df > 2 && df / totalDocs > 0.35) continue;
    const idf = Math.log((totalDocs + 1) / (df + 1)) + 1;
    const specificity = stem.length >= 6 ? 1.15 : 1.0;
    const word = cand.surfaceByStem.get(stem) || anchor.surfaceByStem.get(stem) || stem;
    shared.push({ stem, word, score: idf * specificity, df });
  }

  if (shared.length === 0) {
    return { matched: false, weight: 0, sharedWords: [] };
  }

  shared.sort((a, b) => b.score - a.score || a.word.localeCompare(b.word));

  // Require at least 2 shared distinctive stems normally; allow 1 very specific rare stem
  // only when the mark itself is a terse 1-2 term highlight.
  const terseCandidate = cand.stems.size <= 2;
  const strongSingle = terseCandidate && shared[0].stem.length >= 6 && shared[0].df <= 2;
  if (shared.length < 2 && !strongSingle) {
    return { matched: false, weight: 0, sharedWords: [] };
  }

  const weight = shared.slice(0, 8).reduce((sum, item) => sum + item.score, 0);
  const sharedWords = shared.slice(0, 4).map((item) => item.word);
  return { matched: true, weight, sharedWords };
}

let passageMatcher = matchBySharedRareWords;

/**
 * Exchange the underlying thought-comparison function in one line once
 * connections' shared comparison module lands.
 */
export function setPassageMatcher(fn) {
  passageMatcher = typeof fn === 'function' ? fn : matchBySharedRareWords;
}

export function comparePassages(anchorText, candidateText, corpusStats) {
  return passageMatcher(anchorText, candidateText, corpusStats);
}

// ---------------------------------------------------------------------------
// Tokenization & mtime-validated caches (no fs.watch handles on Windows)
// ---------------------------------------------------------------------------

const PROFILE_CACHE = new Map(); // string -> { stems: Set<string>, surfaceByStem: Map<string, string> }
const MAX_PROFILE_CACHE = 2500;

function extractTokenProfile(text) {
  const s = String(text || '');
  if (!s) return { stems: new Set(), surfaceByStem: new Map() };
  if (s.length <= 32000) {
    const hit = PROFILE_CACHE.get(s);
    if (hit) return hit;
  }
  const { tokens, stems } = extractContentTokens(s);
  const stemSet = new Set();
  const surfaceByStem = new Map();
  for (let i = 0; i < stems.length; i++) {
    const st = stems[i];
    stemSet.add(st);
    if (!surfaceByStem.has(st)) {
      surfaceByStem.set(st, tokens[i] || st);
    }
  }
  const profile = { stems: stemSet, surfaceByStem };
  if (s.length <= 32000) {
    if (PROFILE_CACHE.size >= MAX_PROFILE_CACHE) {
      const oldestKey = PROFILE_CACHE.keys().next().value;
      if (oldestKey !== undefined) PROFILE_CACHE.delete(oldestKey);
    }
    PROFILE_CACHE.set(s, profile);
  }
  return profile;
}

const NOTES_CACHE = new Map(); // archiveKey -> { files: Map<name, { mtimeMs, size, marks }> }
const WORK_META_CACHE = new Map(); // metaPathKey -> { mtimeMs, size, meta }

function archiveKey(archiveDir) {
  return path.resolve(archiveDir).toLowerCase();
}

async function safeStat(filePath) {
  try {
    return await fs.stat(filePath);
  } catch (err) {
    if (err && err.code === 'ENOENT') return null;
    throw err;
  }
}

function isConflictCopyName(name) {
  return Boolean(parseConflictFilename(name));
}

function parseJsonlSafe(raw) {
  const lines = String(raw || '')
    .replace(/\r\n/g, '\n')
    .split('\n');
  const out = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const obj = JSON.parse(trimmed);
      if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
        out.push(obj);
      }
    } catch {
      // Ignore half-written or corrupt lines without losing other records.
    }
  }
  return out;
}

function extractBlockId(mark) {
  if (typeof mark.blockId === 'string' && mark.blockId.trim()) return mark.blockId.trim();
  if (typeof mark.target === 'string' && mark.target.includes(':')) return mark.target.trim();
  return null;
}

function extractTextId(mark) {
  if (typeof mark.textId === 'string' && mark.textId.trim()) return mark.textId.trim();
  const blockId = extractBlockId(mark);
  if (blockId && blockId.includes(':')) {
    return blockId.slice(0, blockId.lastIndexOf(':')).trim() || null;
  }
  if (typeof mark.target === 'string' && mark.target.trim() && !mark.target.includes(':')) {
    return mark.target.trim();
  }
  return null;
}

function normalizeMarkRecord(raw, fallbackWorkId) {
  if (!raw || typeof raw !== 'object' || typeof raw.id !== 'string' || !raw.id.trim()) {
    return null;
  }
  const quote = typeof raw.quote === 'string' ? raw.quote : '';
  const note = typeof raw.note === 'string' ? raw.note : '';
  if (!quote.trim() && !note.trim()) return null;

  const workId = typeof raw.workId === 'string' && isSafeId(raw.workId)
    ? raw.workId
    : (isSafeId(fallbackWorkId) ? fallbackWorkId : null);
  if (!workId) return null;

  const textId = extractTextId(raw);
  const blockId = extractBlockId(raw);
  const dateStr =
    (typeof raw.date === 'string' && raw.date.trim()) ||
    (typeof raw.created === 'string' && raw.created.trim()) ||
    (typeof raw.updated === 'string' && raw.updated.trim()) ||
    null;

  const combinedText = [quote, note].filter(Boolean).join('\n');
  const profile = extractTokenProfile(combinedText);

  return {
    id: raw.id.trim(),
    key: `${workId}/${raw.id.trim()}`,
    uids: markUids(raw),
    kind: typeof raw.kind === 'string' && raw.kind.trim() ? raw.kind.trim() : 'mark',
    date: dateStr,
    workId,
    textId,
    blockId,
    target: typeof raw.target === 'string' ? raw.target : (blockId || textId || workId),
    start: typeof raw.start === 'number' && Number.isFinite(raw.start) ? raw.start : 0,
    end: typeof raw.end === 'number' && Number.isFinite(raw.end) ? raw.end : quote.length,
    quote,
    note,
    motifs: Array.isArray(raw.motifs) ? raw.motifs.map(String) : [],
    links: Array.isArray(raw.links) ? raw.links.map(String) : [],
    combinedText,
    stems: profile.stems,
  };
}

/**
 * Finds the marks an event was about: every mark that descends from the one acted on. Two versions of
 * one note kept side by side share the past from before they parted, and nothing after.
 */
function makeEventMatcher(marks) {
  const byUid = new Map();
  for (const mark of marks) {
    for (const uid of mark.uids) {
      if (!byUid.has(uid)) byUid.set(uid, []);
      byUid.get(uid).push(mark);
    }
  }
  return (ev) => {
    if (!Array.isArray(ev.uids) || ev.uids.length === 0) return [];
    return (byUid.get(ev.uids[0]) || []).filter((m) => ev.uids.every((uid) => m.uids.includes(uid)));
  };
}

/**
 * The note somebody was shown. Its id may have gone to another note since, or it may have been given a new one in a sync:
 * with the `uids` it came with it is that very note or none. Of two versions kept side by side since then neither is taken
 * for it: each has a `v-` of its own since they parted, which the page did not send.
 */
function findMark(marks, annotationId, workId, uids) {
  if (uids !== undefined) {
    if (!Array.isArray(uids) || !uids.length || uids.length > 1000 || !uids.every((u) => typeof u === 'string' && u)) {
      throw httpError(400, 'uids must be the list the note came with.');
    }
    const same = marks.filter((m) => uids.every((u) => m.uids.includes(u)));
    const whole = same.filter((m) => m.uids.every((u) => uids.includes(u) || !u.startsWith('v-')));
    const it = whole.length > 1 ? whole.find((m) => m.id === annotationId && (!workId || m.workId === workId)) : whole[0];
    if (it) return it;
    throw same.length ? httpError(409, 'This note was kept in two versions since. Load the list again.') : httpError(404, 'This note is not there any more.');
  }
  const found = marks.filter((m) => m.id === annotationId && (!workId || m.workId === workId));
  if (found.length === 0) throw httpError(404, `Mark "${annotationId}" not found.`);
  if (found.length > 1) throw httpError(409, `Two books have a mark "${annotationId}". Say which with workId.`);
  return found[0];
}

function clockOf(now) {
  const ms = now == null ? NaN : new Date(now).getTime();
  return Number.isFinite(ms) ? ms : Date.now();
}

/**
 * Load all marks/notes across <archive>/notes/*.jsonl using stat-validated caching.
 */
async function loadAllMarks(archiveDir) {
  const key = archiveKey(archiveDir);
  let bucket = NOTES_CACHE.get(key);
  if (!bucket) {
    bucket = { files: new Map() };
    NOTES_CACHE.set(key, bucket);
  }

  const notesDir = safeResolve(archiveDir, 'notes');
  const entries = (await safeReadDir(notesDir))
    .filter((d) => d.isFile() && d.name.toLowerCase().endsWith('.jsonl') && !isConflictCopyName(d.name))
    .map((d) => d.name)
    .sort(naturalSort);

  const present = new Set(entries);
  for (const cachedName of [...bucket.files.keys()]) {
    if (!present.has(cachedName)) bucket.files.delete(cachedName);
  }

  await Promise.all(
    entries.map(async (fileName) => {
      const filePath = safeResolve(notesDir, fileName);
      const st = await safeStat(filePath);
      if (!st || !st.isFile()) {
        bucket.files.delete(fileName);
        return;
      }
      const prev = bucket.files.get(fileName);
      if (prev && prev.mtimeMs === st.mtimeMs && prev.ctimeMs === st.ctimeMs && prev.size === st.size) {
        return;
      }
      const raw = await fs.readFile(filePath, 'utf8').catch(() => '');
      const fallbackWorkId = path.basename(fileName, '.jsonl');
      const parsed = parseJsonlSafe(raw);
      const marks = [];
      for (const rec of parsed) {
        const norm = normalizeMarkRecord(rec, fallbackWorkId);
        if (norm) marks.push(norm);
      }
      bucket.files.set(fileName, { mtimeMs: st.mtimeMs, ctimeMs: st.ctimeMs, size: st.size, marks });
    })
  );

  const allMarks = [];
  const seenIds = new Set();
  for (const fileName of entries) {
    const entry = bucket.files.get(fileName);
    if (!entry) continue;
    for (const m of entry.marks) {
      if (seenIds.has(m.key)) continue;
      seenIds.add(m.key);
      allMarks.push(m);
    }
  }
  return allMarks;
}

async function loadWorkMeta(archiveDir, workId) {
  if (!workId || !isSafeId(workId)) return null;
  const metaPath = safeResolve(archiveDir, 'books', workId, 'meta.json');
  const st = await safeStat(metaPath);
  const key = metaPath.toLowerCase();
  if (!st || !st.isFile()) {
    WORK_META_CACHE.delete(key);
    return null;
  }
  const prev = WORK_META_CACHE.get(key);
  if (prev && prev.mtimeMs === st.mtimeMs && prev.size === st.size) {
    return prev.meta;
  }
  let meta = null;
  try {
    meta = await readJsonIfExists(metaPath, null);
  } catch {
    meta = null;
  }
  WORK_META_CACHE.set(key, { mtimeMs: st.mtimeMs, size: st.size, meta });
  return meta;
}

// ---------------------------------------------------------------------------
// Append-only event log (<archive>/scholar/returns.jsonl)
// ---------------------------------------------------------------------------

export function returnsLogPath(archiveDir) {
  return safeResolve(archiveDir, 'scholar', 'returns.jsonl');
}

function makeReturnEventId(nowMs) {
  return `ret-${nowMs}-${crypto.randomBytes(4).toString('hex')}`;
}

function parseIsoMs(val) {
  if (!val) return NaN;
  const s = String(val).trim();
  if (!s) return NaN;
  // Date-only YYYY-MM-DD parses as UTC midnight cleanly.
  const ms = Date.parse(s);
  return Number.isFinite(ms) ? ms : NaN;
}

/**
 * Read and fold <archive>/scholar/returns.jsonl deterministically by (at, id).
 * Always reads the single canonical path so sync conflict copies are ignored.
 * `byMark` is keyed by mark.key; events about a removed mark belong to none.
 */
export async function readReturnsLogState(archiveDir, marks = null) {
  const matchEvent = makeEventMatcher(marks || await loadAllMarks(archiveDir));
  const filePath = returnsLogPath(archiveDir);
  let raw = '';
  try {
    raw = await fs.readFile(filePath, 'utf8');
  } catch (err) {
    if (!err || err.code !== 'ENOENT') throw err;
  }

  const events = parseJsonlSafe(raw).filter(
    (e) => typeof e.id === 'string' && e.id.trim() && typeof e.type === 'string' && typeof e.annotationId === 'string'
  );

  // Deterministic chronological fold so two-computer union merges yield identical state.
  events.sort((a, b) => {
    const ta = parseIsoMs(a.at);
    const tb = parseIsoMs(b.at);
    const na = Number.isFinite(ta) ? ta : 0;
    const nb = Number.isFinite(tb) ? tb : 0;
    if (na !== nb) return na - nb;
    return String(a.id).localeCompare(String(b.id));
  });

  const byMark = new Map();
  const lastLead = { today: null, chapter: null, any: null };

  const ensureMarkState = (mark) => {
    let st = byMark.get(mark.key);
    if (!st) {
      st = {
        annotationId: mark.id,
        workId: mark.workId,
        letGo: false,
        letGoAt: null,
        lastShownAt: null,
        shownCount: 0,
        lastActedAt: null,
        lastAction: null,
        keepCount: 0,
        restUntil: null,
        answers: [],
      };
      byMark.set(mark.key, st);
    }
    return st;
  };

  for (const ev of events) {
    const at = typeof ev.at === 'string' ? ev.at : null;
    const matched = matchEvent(ev);

    // A book that led still counts as having led when its mark is gone.
    if (ev.type === 'shown' && ev.lead === true) {
      const surf = ALLOWED_SURFACES.has(ev.surface) ? ev.surface : 'today';
      const leadRec = { markKey: matched[0]?.key || null, workId: ev.workId || null, at, surface: surf };
      lastLead[surf] = leadRec;
      lastLead.any = leadRec;
    }
    for (const mark of matched) applyEvent(ensureMarkState(mark), ev, at);
  }

  return { events, byMark, lastLead };
}

function applyEvent(st, ev, at) {
  if (ev.type === 'shown') {
    st.lastShownAt = at || st.lastShownAt;
    st.shownCount += 1;
    if (typeof ev.restUntil === 'string' && ev.restUntil) {
      const nextMs = parseIsoMs(ev.restUntil);
      const curMs = parseIsoMs(st.restUntil);
      if (Number.isFinite(nextMs) && (!Number.isFinite(curMs) || nextMs > curMs)) {
        st.restUntil = ev.restUntil;
      }
    }
  } else if (ev.type === 'keep') {
    // Only an explicit restore brings back what was let go: this may come from a computer that did not know.
    st.keepCount += 1;
    st.lastActedAt = at || st.lastActedAt;
    st.lastAction = 'keep';
    if (typeof ev.restUntil === 'string' && ev.restUntil) {
      st.restUntil = ev.restUntil;
    }
  } else if (ev.type === 'let-go') {
    st.letGo = true;
    st.letGoAt = at || st.letGoAt;
    st.lastActedAt = at || st.lastActedAt;
    st.lastAction = 'let-go';
    st.restUntil = null;
  } else if (ev.type === 'restore') {
    st.letGo = false;
    st.letGoAt = null;
    st.lastActedAt = at || st.lastActedAt;
    st.lastAction = 'restore';
    st.restUntil = null;
  } else if (ev.type === 'answer') {
    st.lastActedAt = at || st.lastActedAt;
    st.lastAction = 'answer';
    if (typeof ev.restUntil === 'string' && ev.restUntil) {
      st.restUntil = ev.restUntil;
    }
    st.answers.push({
      id: ev.id,
      at,
      kind: ev.answerKind || 'memory',
      ref: ev.answerRef || null,
      ...(ev.projectId ? { projectId: ev.projectId } : {}),
      ...(ev.questionId ? { questionId: ev.questionId } : {}),
    });
  }
}

/**
 * Append one or more event records to <archive>/scholar/returns.jsonl atomically,
 * preserving all existing lines verbatim (including any unreadable lines).
 */
async function appendReturnEvents(archiveDir, newRecords) {
  if (!Array.isArray(newRecords) || newRecords.length === 0) return [];
  return withArchiveLock(archiveDir, async () => {
    const filePath = returnsLogPath(archiveDir);
    await ensureDir(path.dirname(filePath));
    let existing = '';
    try {
      existing = await fs.readFile(filePath, 'utf8');
    } catch (err) {
      if (!err || err.code !== 'ENOENT') throw err;
    }
    const prefix = existing.length > 0 && !existing.endsWith('\n') ? `${existing}\n` : existing;
    const appended = newRecords.map((r) => `${JSON.stringify(r)}\n`).join('');
    await atomicWriteFile(filePath, prefix + appended, 'utf8');
    return newRecords;
  });
}

// ---------------------------------------------------------------------------
// Book / chapter / manuscript loaders (on-demand, O(1) chapters read)
// ---------------------------------------------------------------------------

function blockTextOf(block) {
  if (!block || typeof block !== 'object') return '';
  if (Array.isArray(block.lines)) {
    return block.lines.map((l) => (typeof l === 'string' ? l : (l?.text || ''))).join('\n');
  }
  return typeof block.text === 'string' ? block.text : '';
}

function pageOfBlock(block, chapterObj, startOffset = 0) {
  if (block && Array.isArray(block.pageBreaks) && block.pageBreaks.length > 0) {
    let hit = null;
    for (const pb of block.pageBreaks) {
      if (pb && typeof pb.offset === 'number' && pb.offset <= startOffset) {
        hit = pb;
      }
    }
    if (hit) {
      if (hit.pageLabel != null && String(hit.pageLabel).trim()) return String(hit.pageLabel).trim();
      if (hit.page != null && String(hit.page).trim()) return String(hit.page).trim();
    }
  }
  if (block && block.pageLabel != null && String(block.pageLabel).trim()) return String(block.pageLabel).trim();
  if (block && block.page != null && String(block.page).trim()) return String(block.page).trim();
  if (block && block.label != null && String(block.label).trim()) return String(block.label).trim();
  if (chapterObj && chapterObj.pageLabel != null && String(chapterObj.pageLabel).trim()) return String(chapterObj.pageLabel).trim();
  if (chapterObj && chapterObj.page != null && String(chapterObj.page).trim()) return String(chapterObj.page).trim();
  return null;
}

async function loadChapterByTextId(archiveDir, textId, hintWorkId = null) {
  if (!textId || typeof textId !== 'string' || !isSafeId(textId)) return null;

  const tryWorkDir = async (workId) => {
    if (!workId || !isSafeId(workId)) return null;
    const textDir = safeResolve(archiveDir, 'books', workId, 'text');
    // Fast direct filename guess from `t-<slug>-<n>`
    const numMatch = /-(\d+)$/.exec(textId);
    const tried = new Set();
    if (numMatch) {
      const n = Number(numMatch[1]);
      for (const pad of [3, 2, 1]) {
        const guess = `${String(n).padStart(pad, '0')}.json`;
        if (tried.has(guess)) continue;
        tried.add(guess);
        const obj = await readJsonIfExists(safeResolve(textDir, guess), null).catch(() => null);
        if (obj && obj.id === textId) {
          const meta = await loadWorkMeta(archiveDir, workId);
          return { workId, meta, chapter: obj };
        }
      }
    }
    const files = (await safeReadDir(textDir))
      .filter((d) => d.isFile() && d.name.toLowerCase().endsWith('.json'))
      .map((d) => d.name)
      .sort(naturalSort);
    for (const fileName of files) {
      if (tried.has(fileName)) continue;
      const obj = await readJsonIfExists(safeResolve(textDir, fileName), null).catch(() => null);
      if (obj && obj.id === textId) {
        const meta = await loadWorkMeta(archiveDir, workId);
        return { workId, meta, chapter: obj };
      }
    }
    return null;
  };

  const checkedWorks = new Set();
  if (hintWorkId && isSafeId(hintWorkId)) {
    checkedWorks.add(hintWorkId);
    const hit = await tryWorkDir(hintWorkId);
    if (hit) return hit;
  }

  if (textId.startsWith('t-')) {
    const stem = textId.slice(2).replace(/-\d+$/, '');
    for (const cand of [`w-${stem}`, stem]) {
      if (!isSafeId(cand) || checkedWorks.has(cand)) continue;
      checkedWorks.add(cand);
      const hit = await tryWorkDir(cand);
      if (hit) return hit;
    }
  }

  const booksDir = safeResolve(archiveDir, 'books');
  const bookDirs = (await safeReadDir(booksDir))
    .filter((d) => d.isDirectory() && isSafeId(d.name))
    .map((d) => d.name)
    .sort(naturalSort);

  for (const workId of bookDirs) {
    if (checkedWorks.has(workId)) continue;
    const meta = await loadWorkMeta(archiveDir, workId);
    if (meta) {
      const lists = [meta.textIds, meta.anchorTexts];
      const mentions = lists.some((list) => Array.isArray(list) && list.includes(textId));
      if (mentions) {
        const hit = await tryWorkDir(workId);
        if (hit) return hit;
        checkedWorks.add(workId);
      }
    }
  }

  for (const workId of bookDirs) {
    if (checkedWorks.has(workId)) continue;
    const hit = await tryWorkDir(workId);
    if (hit) return hit;
  }
  return null;
}

function summarizeChapterText(chapterObj, maxChars = 24000) {
  if (!chapterObj || typeof chapterObj !== 'object') return '';
  const blocks = Array.isArray(chapterObj.blocks) ? chapterObj.blocks : [];
  const parts = [];
  let len = 0;
  for (const b of blocks) {
    const t = blockTextOf(b).trim();
    if (!t) continue;
    parts.push(t);
    len += t.length + 1;
    if (len >= maxChars) break;
  }
  return parts.join('\n');
}

async function loadManuscriptChapterContext(archiveDir, manuscriptId, chapterRef) {
  if (!manuscriptId || typeof manuscriptId !== 'string' || !/^ms-[a-z0-9-]+$/i.test(manuscriptId)) {
    return null;
  }
  const msDir = safeResolve(archiveDir, 'manuscripts', manuscriptId);
  const meta = await readJsonIfExists(safeResolve(msDir, 'manuscript.json'), null).catch(() => null);
  if (!meta || typeof meta !== 'object') return null;

  const chapters = Array.isArray(meta.chapters) ? meta.chapters : [];
  let chosen = null;
  if (chapterRef != null && String(chapterRef).trim() !== '') {
    const raw = String(chapterRef).trim();
    const num = /^\d+$/.test(raw) ? parseInt(raw, 10) : NaN;
    chosen = chapters.find(
      (c) =>
        c &&
        (c.id === raw ||
          c.id === `${manuscriptId}/${raw.padStart(2, '0')}` ||
          (Number.isInteger(num) && c.n === num))
    );
  }
  if (!chosen && chapters.length > 0) {
    chosen = [...chapters].sort((a, b) => String(b?.lastEdited || '').localeCompare(String(a?.lastEdited || '')))[0];
  }

  let text = '';
  let file = chosen?.file || null;
  if (!file && chosen && Number.isInteger(chosen.n)) {
    const dirEntries = await safeReadDir(msDir);
    const md = dirEntries.find((d) => {
      if (!d.isFile() || !d.name.toLowerCase().endsWith('.md')) return false;
      const m = /^(\d+)(?:-(.*))?\.md$/i.exec(d.name);
      return m && parseInt(m[1], 10) === chosen.n;
    });
    if (md) file = md.name;
  }
  if (!file && !chosen) {
    const dirEntries = (await safeReadDir(msDir))
      .filter((d) => d.isFile() && d.name.toLowerCase().endsWith('.md'))
      .map((d) => d.name)
      .sort(naturalSort);
    if (dirEntries.length > 0) file = dirEntries[dirEntries.length - 1];
  }
  if (file) {
    text = await fs.readFile(safeResolve(msDir, file), 'utf8').catch(() => '');
  }
  if (!text.trim()) return null;

  const nn = chosen && Number.isInteger(chosen.n) ? String(chosen.n).padStart(2, '0') : null;
  const ref = chosen?.id || (nn ? `${manuscriptId}/${nn}` : manuscriptId);
  const title = chosen?.title || meta.title || manuscriptId;
  return {
    manuscriptId,
    manuscriptTitle: meta.title || manuscriptId,
    chapterId: ref,
    chapterTitle: title,
    route: `#studio/${encodeURIComponent(ref).replace(/%2F/gi, '/')}`,
    text: text.slice(0, 24000),
  };
}

async function loadOpenQuestions(archiveDir) {
  const projects = await listProjects(archiveDir);
  const out = [];
  for (const proj of projects) {
    let notes = [];
    try {
      notes = await listResearchNotes(archiveDir, proj.id, { kind: 'question', status: 'open' });
    } catch {
      continue;
    }
    for (const q of notes) {
      const qText = [q.title, q.body].filter(Boolean).join('\n').trim();
      if (!qText) continue;
      out.push({
        projectId: proj.id,
        projectTitle: proj.title || proj.id,
        questionId: q.id,
        title: q.title || q.id,
        text: qText,
        route: `#questions/${encodeURIComponent(proj.id)}`,
      });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Place-in-book resolution for the selected handful (at most 5 marks)
// ---------------------------------------------------------------------------

function makeReaderRoute(textId, blockId) {
  if (!textId) return null;
  if (!blockId) return `#reader/${encodeURIComponent(textId)}`;
  return `#reader/${encodeURIComponent(textId)}?at=${encodeURIComponent(blockId).replace(/%3A/gi, ':')}`;
}

async function resolveMarkInBook(archiveDir, mark, chapterCache) {
  const meta = await loadWorkMeta(archiveDir, mark.workId);
  let loadedChapter = null;
  if (mark.textId) {
    const cacheKey = `${mark.workId}::${mark.textId}`;
    if (chapterCache.has(cacheKey)) {
      loadedChapter = chapterCache.get(cacheKey);
    } else {
      loadedChapter = await loadChapterByTextId(archiveDir, mark.textId, mark.workId);
      chapterCache.set(cacheKey, loadedChapter);
    }
  }

  const chapterObj = loadedChapter?.chapter || null;
  const workMeta = loadedChapter?.meta || meta || null;
  const blocks = Array.isArray(chapterObj?.blocks) ? chapterObj.blocks : [];
  const footnotes = Array.isArray(chapterObj?.footnotes) ? chapterObj.footnotes : [];

  let blockIdx = -1;
  let matchedBlock = null;
  if (mark.blockId) {
    blockIdx = blocks.findIndex((b) => b && (b.id === mark.blockId || `${chapterObj?.id}:${b.id}` === mark.blockId));
    if (blockIdx !== -1) {
      matchedBlock = blocks[blockIdx];
    } else {
      matchedBlock = footnotes.find((f) => f && (f.id === mark.blockId || `${chapterObj?.id}:${f.id}` === mark.blockId)) || null;
    }
  }
  if (!matchedBlock && mark.quote && blocks.length > 0) {
    const q = mark.quote.trim();
    if (q) {
      blockIdx = blocks.findIndex((b) => blockTextOf(b).includes(q));
      if (blockIdx !== -1) matchedBlock = blocks[blockIdx];
    }
  }

  const before = blockIdx > 0 ? blockTextOf(blocks[blockIdx - 1]).trim() || null : null;
  const blockText = matchedBlock ? blockTextOf(matchedBlock).trim() || null : null;
  const after = blockIdx !== -1 && blockIdx + 1 < blocks.length
    ? blockTextOf(blocks[blockIdx + 1]).trim() || null
    : null;

  const resolvedBlockId = matchedBlock?.id || mark.blockId || null;
  const page = pageOfBlock(matchedBlock, chapterObj, mark.start);

  return {
    work: {
      id: mark.workId,
      title: workMeta?.title || mark.workId,
      author: workMeta?.author || '',
      year: workMeta?.year ?? null,
    },
    chapter: mark.textId
      ? {
          id: mark.textId,
          title: chapterObj?.title || '',
          n: chapterObj?.n ?? null,
          page,
        }
      : null,
    place: {
      workId: mark.workId,
      textId: mark.textId,
      blockId: resolvedBlockId,
      start: mark.start,
      end: mark.end,
      page,
      route: makeReaderRoute(mark.textId, resolvedBlockId),
      context: {
        before,
        block: blockText,
        after,
      },
    },
  };
}

// ---------------------------------------------------------------------------
// Plain-English unseen label: when it was marked, never how long ago
// ---------------------------------------------------------------------------

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
  'August', 'September', 'October', 'November', 'December'];

function formatUnseenLabel(markedMs, nowMs) {
  const marked = new Date(markedMs);
  const year = marked.getUTCFullYear();
  const month = MONTHS[marked.getUTCMonth()];
  return year === new Date(nowMs).getUTCFullYear() ? `Marked in ${month}` : `Marked in ${month} ${year}`;
}

function buildCorpusStats(activeMarks) {
  const stemDf = new Map();
  for (const m of activeMarks) {
    for (const s of m.stems) {
      stemDf.set(s, (stemDf.get(s) || 0) + 1);
    }
  }
  return { totalDocs: Math.max(1, activeMarks.length), stemDf };
}

function markLinksToTarget(mark, workId, textId) {
  if (!Array.isArray(mark.links) || mark.links.length === 0) return false;
  for (const link of mark.links) {
    if (textId && (link === textId || link.startsWith(`${textId}:`))) return true;
    if (workId && link === workId) return true;
  }
  return false;
}

/** The paragraph of a chapter that a mark of yours is linked to, or null. A link to the book alone names no place. */
function linkedPlace(mark, chapter) {
  const blocks = Array.isArray(chapter.blocks) ? chapter.blocks : [];
  for (const link of Array.isArray(mark.links) ? mark.links : []) {
    const block = typeof link === 'string' && link.startsWith(`${chapter.id}:`) ? blocks.find((b) => b?.id === link) : null;
    const text = block ? blockTextOf(block) : '';
    if (text.trim()) return { blockId: block.id, start: 0, end: text.length, words: [] };
  }
  return null;
}

// ---------------------------------------------------------------------------
// Public API: getReturningMarks (for=today and for=chapter)
// ---------------------------------------------------------------------------

export async function getReturningMarks(archiveDir, options = {}) {
  const nowMs = clockOf(options.now);
  const generatedAt = new Date(nowMs).toISOString();

  const limitStr = options.limit != null ? String(options.limit).trim() : '';
  const rawLimit = limitStr !== '' ? Number(limitStr) : DEFAULT_LIMIT;
  if (!Number.isInteger(rawLimit) || rawLimit < 1 || rawLimit > MAX_LIMIT) {
    throw httpError(400, `limit must be an integer between 1 and ${MAX_LIMIT}.`);
  }

  const rawUnseenDays = options.unseenDays != null ? Number(options.unseenDays) : DEFAULT_UNSEEN_DAYS;
  const unseenDays = Number.isFinite(rawUnseenDays) && rawUnseenDays >= 1 ? rawUnseenDays : DEFAULT_UNSEEN_DAYS;

  let surface = options.for != null && String(options.for).trim() !== ''
    ? String(options.for).trim().toLowerCase()
    : (options.textId && !options.manuscriptId ? 'chapter' : 'today');
  if (!ALLOWED_SURFACES.has(surface)) {
    throw httpError(400, 'for must be "today" or "chapter".');
  }
  const limit = surface === 'chapter' ? Math.min(rawLimit, MOST_IN_A_CHAPTER) : rawLimit;

  if (options.textId != null && String(options.textId).trim() !== '' && !isSafeId(String(options.textId).trim())) {
    throw httpError(400, 'Invalid textId.');
  }
  if (
    options.manuscriptId != null &&
    String(options.manuscriptId).trim() !== '' &&
    !/^ms-[a-z0-9-]+$/i.test(String(options.manuscriptId).trim())
  ) {
    throw httpError(400, 'Invalid manuscriptId.');
  }

  const allMarks = await loadAllMarks(archiveDir);
  const [logState, stateWrap, openQuestions] = await Promise.all([
    readReturnsLogState(archiveDir, allMarks),
    getState(archiveDir).catch(() => ({ state: {} })),
    loadOpenQuestions(archiveDir),
  ]);
  const appState = stateWrap && typeof stateWrap.state === 'object' && stateWrap.state ? stateWrap.state : {};

  // Rule: what was let go is NEVER eligible and NEVER used as a reason or corpus signal for anything again.
  const activeMarks = allMarks.filter((m) => !logState.byMark.get(m.key)?.letGo);
  if (activeMarks.length === 0) {
    return { surface, generatedAt, context: {}, items: [] };
  }

  const corpusStats = buildCorpusStats(activeMarks);

  // Determine current reading & writing context
  const explicitTextId = options.textId ? String(options.textId).trim() : null;
  const stateReaderId = typeof appState?.['last.reader'] === 'string' && isSafeId(appState['last.reader'])
    ? appState['last.reader']
    : null;
  const activeTextId = explicitTextId || stateReaderId || null;

  let activeMsId = options.manuscriptId ? String(options.manuscriptId).trim() : null;
  let activeChapterRef = options.chapter != null && String(options.chapter).trim() !== ''
    ? String(options.chapter).trim()
    : null;

  if (!activeMsId && surface === 'today' && typeof appState?.['last.studio'] === 'string') {
    const studioVal = appState['last.studio'].trim();
    const slash = studioVal.indexOf('/');
    const msPart = slash === -1 ? studioVal : studioVal.slice(0, slash);
    const chPart = slash === -1 ? null : studioVal.slice(slash + 1);
    if (/^ms-[a-z0-9-]+$/i.test(msPart)) {
      activeMsId = msPart;
      if (!activeChapterRef && chPart) activeChapterRef = chPart;
    }
  }

  const [readingCtxLoaded, writingCtx] = await Promise.all([
    activeTextId ? loadChapterByTextId(archiveDir, activeTextId) : Promise.resolve(null),
    surface === 'today' && activeMsId
      ? loadManuscriptChapterContext(archiveDir, activeMsId, activeChapterRef)
      : Promise.resolve(null),
  ]);

  const readingCtx = readingCtxLoaded
    ? {
        workId: readingCtxLoaded.workId,
        workTitle: readingCtxLoaded.meta?.title || readingCtxLoaded.workId,
        textId: readingCtxLoaded.chapter.id,
        chapterTitle: readingCtxLoaded.chapter.title || '',
        route: makeReaderRoute(readingCtxLoaded.chapter.id, null),
        text: surface === 'chapter' ? '' : summarizeChapterText(readingCtxLoaded.chapter),
      }
    : null;

  if (surface === 'chapter' && !readingCtx) {
    return {
      surface: 'chapter',
      generatedAt,
      context: { textId: activeTextId },
      items: [],
    };
  }

  // Beside a chapter only what one of its paragraphs answers, or what you linked to one yourself. What stands
  // in a margin stays there until you let it go: a mark shown this morning, or kept, rests for the morning page alone.
  const isResting = (st) => {
    const until = st?.restUntil ? parseIsoMs(st.restUntil) : NaN;
    return Number.isFinite(until) && nowMs < until;
  };
  const answers = surface === 'chapter'
    ? await answersIn(
        archiveDir,
        { ...readingCtxLoaded.chapter, author: readingCtxLoaded.meta?.author || '' },
        activeMarks.filter((m) => m.textId !== readingCtx.textId),
        { model: options.model }
      ).catch(() => new Map())
    : null;

  // Filter marks eligible right now (never let-go, in the morning never resting, never accumulating overdue debt)
  const eligible = [];
  for (const mark of activeMarks) {
    const st = logState.byMark.get(mark.key) || null;
    if (surface === 'today' && isResting(st)) continue;
    // Never echo a mark from the exact chapter currently open in front of you
    if (readingCtx && mark.textId && mark.textId === readingCtx.textId) {
      if (surface === 'chapter') continue;
    }

    let bestCandidate = null;

    if (surface === 'chapter') {
      const answer = answers.get(mark.key) || null;
      const linked = linkedPlace(mark, readingCtxLoaded.chapter);
      if (answer || linked) {
        const sameBook = mark.workId === readingCtx.workId;
        bestCandidate = {
          mark,
          state: st,
          tier: linked ? 0 : sameBook ? 2 : 1, // what you put beside it yourself comes first
          weight: (answer?.score || 0) + (linked ? 3 : 0),
          at: linked || answer.at,
          reason: {
            kind: 'reading',
            label: sameBook ? 'Elsewhere in this book' : 'Echoes this chapter',
            ref: readingCtx.textId,
            title: readingCtx.chapterTitle || readingCtx.workTitle,
            route: readingCtx.route,
            ...(answer && !linked ? { sharedWords: answer.sharedWords } : {}),
          },
        };
      }
    } else {
      // surface === 'today' (morning page)
      // 1. Tied to what you are writing now
      if (writingCtx && writingCtx.text) {
        const wCmp = comparePassages(writingCtx.text, mark.combinedText, corpusStats);
        if (wCmp.matched) {
          bestCandidate = {
            mark,
            state: st,
            tier: 1,
            weight: wCmp.weight,
            reason: {
              kind: 'writing',
              label: `Echoes your draft “${writingCtx.chapterTitle}”`,
              ref: writingCtx.chapterId,
              title: writingCtx.chapterTitle,
              route: writingCtx.route,
              ...(wCmp.sharedWords.length > 0 ? { sharedWords: wCmp.sharedWords } : {}),
            },
          };
        }
      }

      // 2. Tied to what you are reading now (from another chapter or book)
      if (!bestCandidate && readingCtx && readingCtx.text && mark.textId !== readingCtx.textId) {
        const linked = markLinksToTarget(mark, readingCtx.workId, readingCtx.textId);
        const rCmp = comparePassages(readingCtx.text, mark.combinedText, corpusStats);
        if (rCmp.matched || linked) {
          const placeTitle = readingCtx.chapterTitle && readingCtx.chapterTitle !== readingCtx.workTitle
            ? `${readingCtx.workTitle} — ${readingCtx.chapterTitle}`
            : readingCtx.workTitle;
          bestCandidate = {
            mark,
            state: st,
            tier: 2,
            weight: (rCmp.weight || 0) + (linked ? 3 : 0),
            reason: {
              kind: 'reading',
              label: `Echoes “${placeTitle}” you are reading`,
              ref: readingCtx.textId,
              title: placeTitle,
              route: readingCtx.route,
              ...(rCmp.sharedWords.length > 0 ? { sharedWords: rCmp.sharedWords } : {}),
            },
          };
        }
      }

      // 3. Tied to an open question
      if (!bestCandidate && openQuestions.length > 0) {
        let bestQ = null;
        for (const q of openQuestions) {
          const qCmp = comparePassages(q.text, mark.combinedText, corpusStats);
          if (qCmp.matched && (!bestQ || qCmp.weight > bestQ.weight)) {
            bestQ = { q, cmp: qCmp };
          }
        }
        if (bestQ) {
          bestCandidate = {
            mark,
            state: st,
            tier: 3,
            weight: bestQ.cmp.weight,
            reason: {
              kind: 'question',
              label: `Tied to your open question “${bestQ.q.title}”`,
              ref: `${bestQ.q.projectId}/${bestQ.q.questionId}`,
              projectId: bestQ.q.projectId,
              questionId: bestQ.q.questionId,
              title: bestQ.q.title,
              route: bestQ.q.route,
              ...(bestQ.cmp.sharedWords.length > 0 ? { sharedWords: bestQ.cmp.sharedWords } : {}),
            },
          };
        }
      }

      // 4. Long unseen (never overdue, never filler for recent marks)
      if (!bestCandidate && mark.date) {
        const createdMs = parseIsoMs(mark.date);
        const lastTouchMs = Math.max(
          Number.isFinite(createdMs) ? createdMs : NaN,
          parseIsoMs(st?.lastShownAt) || 0,
          parseIsoMs(st?.lastActedAt) || 0
        );
        if (Number.isFinite(createdMs) && Number.isFinite(lastTouchMs)) {
          const unseenMs = nowMs - lastTouchMs;
          const ageDays = Math.floor((nowMs - createdMs) / DAY_MS);
          if (unseenMs >= unseenDays * DAY_MS && ageDays >= unseenDays) {
            bestCandidate = {
              mark,
              state: st,
              tier: 4,
              // Gently favor longer-unseen marks with personal notes, without turning into overdue debt
              weight: Math.min(ageDays, 365) / 365 + (mark.note.trim() ? 0.25 : 0),
              reason: {
                kind: 'unseen',
                label: formatUnseenLabel(createdMs, nowMs),
                ref: null,
                title: null,
                route: null,
                since: mark.date.slice(0, 10),
              },
            };
          }
        }
      }
    }

    if (bestCandidate) {
      eligible.push(bestCandidate);
    }
  }

  if (eligible.length === 0) {
    return {
      surface,
      generatedAt,
      context: {
        ...(readingCtx ? { reading: { workId: readingCtx.workId, textId: readingCtx.textId, title: readingCtx.chapterTitle || readingCtx.workTitle } } : {}),
        ...(writingCtx ? { writing: { manuscriptId: writingCtx.manuscriptId, chapterId: writingCtx.chapterId, title: writingCtx.chapterTitle } } : {}),
      },
      items: [],
    };
  }

  // Sort eligible by tier ascending, weight descending, then deterministic id
  eligible.sort((a, b) => {
    if (a.tier !== b.tier) return a.tier - b.tier;
    if (Math.abs(b.weight - a.weight) > 1e-9) return b.weight - a.weight;
    return naturalSort(a.mark.id, b.mark.id) || naturalSort(a.mark.workId, b.mark.workId);
  });

  // Rule: in the morning the same book or passage does not lead twice in a row while another one qualifies.
  const prevLead = logState.lastLead[surface] || logState.lastLead.any;
  const pickLead = () => {
    if (!prevLead || surface === 'chapter') return eligible[0];
    const diffBook = eligible.find(
      (c) => c.mark.workId !== prevLead.workId
    );
    if (diffBook) return diffBook;
    const diffMark = eligible.find((c) => c.mark.key !== prevLead.markKey);
    if (diffMark) return diffMark;
    return eligible[0];
  };

  const leadChoice = pickLead();
  const selected = [leadChoice];
  const usedIds = new Set([leadChoice.mark.key]);
  const usedWorks = new Set([leadChoice.mark.workId]);

  // First pass: prefer distinct books so one book never dominates, except over what you linked yourself
  for (const cand of eligible) {
    if (selected.length >= limit) break;
    if (usedIds.has(cand.mark.key) || (cand.tier !== 0 && usedWorks.has(cand.mark.workId))) continue;
    selected.push(cand);
    usedIds.add(cand.mark.key);
    usedWorks.add(cand.mark.workId);
  }
  // Second pass: allow additional passages from already-represented books if fewer distinct books qualified
  for (const cand of eligible) {
    if (selected.length >= limit) break;
    if (usedIds.has(cand.mark.key)) continue;
    selected.push(cand);
    usedIds.add(cand.mark.key);
  }

  // Resolve exact book place & surrounding context for only the small selected handful
  const chapterCache = new Map();
  const items = await Promise.all(
    selected.map(async (cand) => {
      const resolved = await resolveMarkInBook(archiveDir, cand.mark, chapterCache);
      return {
        annotationId: cand.mark.id,
        uids: cand.mark.uids,
        kind: cand.mark.kind,
        date: cand.mark.date,
        quote: cand.mark.quote,
        note: cand.mark.note,
        motifs: cand.mark.motifs,
        work: resolved.work,
        chapter: resolved.chapter,
        place: resolved.place,
        ...(cand.at ? { at: cand.at } : {}),
        reason: cand.reason,
        history: {
          lastShownAt: cand.state?.lastShownAt || null,
          lastActedAt: cand.state?.lastActedAt || null,
          lastAction: cand.state?.lastAction || null,
          answersCount: cand.state?.answers?.length || 0,
        },
      };
    })
  );

  // Optionally record shown immediately in the same call
  if (options.recordShown === true && items.length > 0) {
    const contextRef = surface === 'chapter'
      ? (readingCtx?.textId || null)
      : (writingCtx?.chapterId || readingCtx?.textId || null);
    await recordShownReturns(archiveDir, {
      surface,
      contextRef,
      items: items.map((item, idx) => ({
        annotationId: item.annotationId,
        uids: item.uids,
        workId: item.work.id,
        lead: idx === 0,
        reasonKind: item.reason.kind,
      })),
    }, { now: nowMs });
  }

  return {
    surface,
    generatedAt,
    context: {
      ...(readingCtx ? { reading: { workId: readingCtx.workId, textId: readingCtx.textId, title: readingCtx.chapterTitle || readingCtx.workTitle } } : {}),
      ...(writingCtx ? { writing: { manuscriptId: writingCtx.manuscriptId, chapterId: writingCtx.chapterId, title: writingCtx.chapterTitle } } : {}),
    },
    items,
  };
}

// ---------------------------------------------------------------------------
// Public API: recordShownReturns
// ---------------------------------------------------------------------------

// `now` is an option for tests, never read from the body: a request cannot date its own history.
export async function recordShownReturns(archiveDir, body = {}, { now } = {}) {
  assertObject(body, 'Shown payload');
  const surface = body.surface != null && String(body.surface).trim() !== ''
    ? String(body.surface).trim().toLowerCase()
    : 'today';
  if (!ALLOWED_SURFACES.has(surface)) {
    throw httpError(400, 'surface must be "today" or "chapter".');
  }
  if (!Array.isArray(body.items)) {
    throw httpError(400, 'items must be an array.');
  }
  if (body.items.length === 0) {
    return { ok: true, recorded: 0, events: [] };
  }
  if (body.items.length > MAX_LIMIT) {
    throw httpError(400, `At most ${MAX_LIMIT} shown items may be recorded at once.`);
  }

  const nowMs = clockOf(now);
  const at = new Date(nowMs).toISOString();
  const restUntil = new Date(nowMs + PASSIVE_COOLDOWN_DAYS * DAY_MS).toISOString();

  const allMarks = await loadAllMarks(archiveDir);
  const logState = await readReturnsLogState(archiveDir, allMarks);

  const hasExplicitLead = body.items.some((x) => x && x.lead === true);
  const seenIds = new Set();
  const events = [];
  for (let i = 0; i < body.items.length; i++) {
    const raw = body.items[i];
    if (!raw || typeof raw !== 'object') {
      throw httpError(400, 'Each shown item must be an object.');
    }
    const annotationId = assertSafeId(String(raw.annotationId || '').trim(), 'annotationId');
    const mark = findMark(allMarks, annotationId, raw.workId, raw.uids);
    if (seenIds.has(mark.key)) continue;
    seenIds.add(mark.key);
    // Never record shown for a mark that has been let go.
    if (logState.byMark.get(mark.key)?.letGo) continue;

    events.push({
      id: makeReturnEventId(nowMs),
      at,
      type: 'shown',
      annotationId: mark.id,
      workId: mark.workId,
      uids: mark.uids,
      surface,
      lead: hasExplicitLead ? raw.lead === true : events.length === 0,
      reasonKind: typeof raw.reasonKind === 'string' && raw.reasonKind.trim() ? raw.reasonKind.trim() : null,
      contextRef: typeof body.contextRef === 'string' && body.contextRef.trim() ? body.contextRef.trim() : null,
      restUntil,
    });
  }

  await appendReturnEvents(archiveDir, events);
  return { ok: true, recorded: events.length, events };
}

// ---------------------------------------------------------------------------
// Public API: actOnReturningMark (keep | let-go | answer | restore)
// ---------------------------------------------------------------------------

export async function actOnReturningMark(archiveDir, annotationId, body = {}, { now } = {}) {
  const cleanId = assertSafeId(String(annotationId || '').trim(), 'annotationId');
  assertObject(body, 'Action payload');

  const action = typeof body.action === 'string' ? body.action.trim().toLowerCase() : '';
  if (!ALLOWED_ACTIONS.has(action)) {
    throw httpError(400, 'action must be keep, let-go, answer, or restore.');
  }

  const nowMs = clockOf(now);
  const at = new Date(nowMs).toISOString();

  const allMarks = await loadAllMarks(archiveDir);
  const logState = await readReturnsLogState(archiveDir, allMarks);
  const mark = findMark(allMarks, cleanId, body.workId, body.uids);
  const prevState = logState.byMark.get(mark.key) || null;

  let event;
  let createdAnswer = null;

  if (action === 'keep') {
    const keepIdx = Math.min(prevState?.keepCount || 0, KEEP_REST_SCHEDULE_DAYS.length - 1);
    const restDays = KEEP_REST_SCHEDULE_DAYS[keepIdx];
    const restUntil = new Date(nowMs + restDays * DAY_MS).toISOString();
    event = {
      id: makeReturnEventId(nowMs),
      at,
      type: 'keep',
      annotationId: mark.id,
      workId: mark.workId,
      uids: mark.uids,
      restDays,
      restUntil,
    };
  } else if (action === 'let-go') {
    event = {
      id: makeReturnEventId(nowMs),
      at,
      type: 'let-go',
      annotationId: mark.id,
      workId: mark.workId,
      uids: mark.uids,
      letGo: true,
    };
  } else if (action === 'restore') {
    event = {
      id: makeReturnEventId(nowMs),
      at,
      type: 'restore',
      annotationId: mark.id,
      workId: mark.workId,
      uids: mark.uids,
      letGo: false,
    };
  } else if (action === 'answer') {
    const rawText = body.text !== undefined ? body.text : body.answer;
    if (typeof rawText !== 'string' || !rawText.trim()) {
      throw httpError(400, 'An answer requires non-empty text.');
    }
    if (!rawText.isWellFormed()) {
      throw httpError(400, 'Answer text contains invalid Unicode.');
    }

    const workMeta = await loadWorkMeta(archiveDir, mark.workId);
    const workTitle = workMeta?.title || mark.workId;
    const defaultTitle = `On ${workTitle}`;
    const title = typeof body.title === 'string' && body.title.trim() ? body.title.trim() : defaultTitle;

    const projectId = body.projectId != null && String(body.projectId).trim() !== ''
      ? assertSafeId(String(body.projectId).trim(), 'projectId')
      : null;
    const questionId = body.questionId != null && String(body.questionId).trim() !== ''
      ? assertSafeId(String(body.questionId).trim(), 'questionId')
      : null;

    if ((projectId && !questionId) || (!projectId && questionId)) {
      throw httpError(400, 'Answering under a research question requires both projectId and questionId.');
    }

    const restUntil = new Date(nowMs + ANSWER_REST_DAYS * DAY_MS).toISOString();

    if (projectId && questionId) {
      const parentQuestion = await getResearchNote(archiveDir, projectId, questionId);
      if (!parentQuestion) {
        throw httpError(404, `Question "${questionId}" not found in project "${projectId}".`);
      }
      if (parentQuestion.kind !== 'question') {
        throw httpError(400, `Note "${questionId}" is not a research question.`);
      }
      const relation = typeof body.relation === 'string' && body.relation.trim()
        ? body.relation.trim().toLowerCase()
        : 'context';
      if (!ALLOWED_RELATIONS.has(relation)) {
        throw httpError(400, 'relation must be supports, contradicts, context, or question.');
      }

      const link = {
        ref: mark.blockId || mark.textId || mark.workId,
        relation,
        workId: mark.workId,
        ...(mark.textId ? { textId: mark.textId } : {}),
        ...(mark.blockId ? { blockId: mark.blockId } : {}),
        ...(Number.isInteger(mark.start) && mark.start >= 0 ? { start: mark.start } : {}),
        ...(Number.isInteger(mark.end) && mark.end >= 0 ? { end: mark.end } : {}),
        ...(mark.quote ? { quote: mark.quote } : {}),
      };

      // Preserve the person's answer text verbatim in body; original mark in notes/*.jsonl stays untouched.
      const note = await createResearchNote(archiveDir, projectId, {
        kind: 'evidence',
        title,
        body: rawText,
        parentId: questionId,
        links: [link],
      });
      createdAnswer = { kind: 'question', note };
      event = {
        id: makeReturnEventId(nowMs),
        at,
        type: 'answer',
        annotationId: mark.id,
        workId: mark.workId,
        uids: mark.uids,
        answerKind: 'question',
        answerRef: note.id,
        projectId,
        questionId,
        restUntil,
      };
    } else {
      // Save verbatim answer as a plain-Markdown entry in Your memory (memory/yours/*.md).
      const { entry } = await createMemoryEntry(archiveDir, {
        title,
        date: todayIso(new Date(nowMs)),
        body: rawText,
        kind: 'reflection',
        links: [mark.blockId || mark.textId || mark.workId],
      });
      createdAnswer = { kind: 'memory', entry };
      event = {
        id: makeReturnEventId(nowMs),
        at,
        type: 'answer',
        annotationId: mark.id,
        workId: mark.workId,
        uids: mark.uids,
        answerKind: 'memory',
        answerRef: entry.id,
        restUntil,
      };
    }
  }

  await appendReturnEvents(archiveDir, [event]);
  const updatedLog = await readReturnsLogState(archiveDir, allMarks);
  const updatedState = updatedLog.byMark.get(mark.key) || null;

  return {
    ok: true,
    action,
    annotationId: mark.id,
    workId: mark.workId,
    ...(createdAnswer ? { answer: createdAnswer } : {}),
    event,
    state: updatedState,
  };
}

// ---------------------------------------------------------------------------
// Public API: listLetGoMarks (so anything let go stays findable & reversible)
// ---------------------------------------------------------------------------

export async function listLetGoMarks(archiveDir) {
  const allMarks = await loadAllMarks(archiveDir);
  const logState = await readReturnsLogState(archiveDir, allMarks);

  const letGoEntries = [];
  for (const mark of allMarks) {
    const st = logState.byMark.get(mark.key);
    if (st?.letGo) letGoEntries.push({ mark, st });
  }

  letGoEntries.sort((a, b) => String(b.st.letGoAt || '').localeCompare(String(a.st.letGoAt || '')) || naturalSort(a.mark.id, b.mark.id));

  const items = await Promise.all(
    letGoEntries.map(async ({ mark, st }) => {
      const meta = await loadWorkMeta(archiveDir, mark.workId);
      return {
        annotationId: mark.id,
        uids: mark.uids,
        kind: mark.kind,
        date: mark.date,
        quote: mark.quote,
        note: mark.note,
        work: {
          id: mark.workId,
          title: meta?.title || mark.workId,
          author: meta?.author || '',
        },
        place: {
          workId: mark.workId,
          textId: mark.textId,
          blockId: mark.blockId,
          route: makeReaderRoute(mark.textId, mark.blockId),
        },
        letGoAt: st.letGoAt,
      };
    })
  );

  return { items };
}
