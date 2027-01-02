import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  safeResolve,
  ensureDir,
  atomicWriteJson,
  readJsonIfExists,
  todayIso,
} from '../fs-atomic.mjs';
import { newId } from '../given-ids.mjs';
import { stateForAgents } from '../graph-private.mjs';
import { discoverUnlistedChapters, findChapterFileOnDisk, numberInName } from '../manuscripts/paths.mjs';
import { closedBy, onDisk, wholeRef } from '../notes/same-name.mjs';
import { makeNote } from '../notes/filing.mjs';
import { getNote, saveNote } from '../notes/store.mjs';
import { originalNameOf } from '../sync/names.mjs';
import { besideWhichKept, copyOfChapter, isKeptFromObsidian, originalsOfNote } from '../sync/pages.mjs';
import { bookWords, notePlace } from '../passage-blocks.mjs';
import { pointedAtNow, saidByPage } from '../memory/as-given.mjs';
import { withArchiveLock } from '../memory/lock.mjs';
import {
  addMemoryEntry,
  reviseMemoryEntry,
  retractMemoryEntry,
  listAgentMemory,
  keptAboutYou,
  getMemoryEntry,
  noteForTheWork,
  saidOfTheDraft,
  listAboutYou,
  sameAboutYou,
  saidAgain,
  sameWords,
  selectRelevantMemory,
  previewOutbound,
  recordOutbound,
  listOutbound,
  resolveAnchorRef,
  exclusionsForAgents,
  loadArchiveExclusionMap,
  matchExclusion,
  passageRule,
  isMemoryEntryExcluded,
  matchKept,
  noteIdsBefore,
} from '../memory/index.mjs';
import { bookAllowance } from '../memory/book-left-out.mjs';
import {
  collectAnchorSources,
  collectFlatSources,
  collectMcpReadSources,
  createTurnGateContext,
  mayTurnGoAlong,
  mergeSources,
} from './turn-sources.mjs';
import { dayOf } from '../manuscripts/days.mjs';
import { GRAPH_IDS, validateDirectives } from '../vocab/validate.mjs';
import { loadArchiveRefIndex, buildArchivePromptContext, sanitizeArrangeStateForLeftOut } from '../vocab/archive-index.mjs';
import { unreadIn } from '../morning.mjs';
import {
  AGENT_IDS,
  normalizeAgentId,
  assertAgentAllowedOnArchive,
  getAgentIsolation,
  probeSingleAgent,
  streamAgentReply,
} from './cli.mjs';
import { createActionStreamSplitter } from './stream-splitter.mjs';
import { wrote } from '../writers.mjs';
import { projectRules, namedSkills } from './project-rules.mjs';
import { buildConversationPrompt, buildQuickPrompt, buildCruxPrompt, buildExplainPrompt, givenAs, givenIn } from './prompt.mjs';
import { answeredRoute, asksForAction, asksForRearrange, routeQuestion } from './route-model.mjs';
import { sanitizeModelId } from './models.mjs';
import {
  buildKnowsReceipt,
  defaultExplainPrompt,
  filterMemoryForHorizon,
  gatherContext,
  normalizeExplainInput,
  saveBookStory,
} from './knows.mjs';
import { afterStands } from '../readers/material.mjs';

const VALID_SURFACES = new Set(['reader', 'studio', 'note', 'memory', 'discovery', 'library', 'graph', 'questions', 'sources', 'morning']);
const ARCHIVE_REF_VERBS = new Set(['passages.gather', 'thread.follow', 'page.fold', 'library.group', 'desk.set', 'morning.compose', 'draft.aim']);
const WHEN_SUPPORTED = new Set([...ARCHIVE_REF_VERBS, 'graph.compose', 'graph.wear']); // as in ../arrange.mjs
const SHELL_VERBS = new Set([
  'theme.switch', 'tokens.tune', 'layout.arrange', 'library.order', 'library.pull',
  'library.group', 'list.arrange', 'passages.gather', 'thread.follow', 'page.fold',
  'desk.set', 'morning.compose', 'draft.aim', 'graph.direct', 'graph.compose', 'graph.wear', 'view.keep', 'view.revert',
]);

// The answers being written now, so that they can be stopped. While you change to another archive two are open here,
// and both have an s-01.
export const activeRuns = new Map(); // runKey -> { runId, controller, turnId, agent }
export const runKey = (archiveDir, id) => `${path.resolve(archiveDir)}::${String(id).trim().toLowerCase()}`;
const recentEphemeralQuick = new Map(); // resolvedArchiveDir -> Array<entry>
const sha256Hex = (s) => crypto.createHash('sha256').update(String(s || ''), 'utf8').digest('hex');

function rememberEphemeralQuick(archiveDir, entry) {
  const key = path.resolve(archiveDir);
  let list = recentEphemeralQuick.get(key);
  if (!list) {
    list = [];
    recentEphemeralQuick.set(key, list);
  }
  list.push(entry);
  if (list.length > 200) list.splice(0, list.length - 200);
}

function httpError(statusCode, message) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

export function normalizeSurface(place) {
  if (typeof place !== 'string' || !place.trim()) return 'reader';
  const cleaned = place.trim().toLowerCase().replace(/^#/, '').split(/[/?:#\s]/)[0];
  if (VALID_SURFACES.has(cleaned)) return cleaned;
  if (cleaned === 'human-memory' || cleaned === 'agent-memory') return 'memory';
  if (cleaned === 'discoveries') return 'discovery';
  if (cleaned === 'notes') return 'note';
  return 'reader';
}

function extractBlockText(block) {
  if (!block || typeof block !== 'object') return '';
  let text = bookWords(block);
  if (block.speaker) text = `${block.speaker}: ${text}`;
  return text.trim();
}

export function normalizeAnchorInput(rawAnchor) {
  if (!rawAnchor || typeof rawAnchor !== 'object') return null;
  if (Array.isArray(rawAnchor.refs)) {
    const refs = rawAnchor.refs.map((r) => String(r || '').trim()).filter(Boolean);
    if (refs.length === 0) return null;
    const out = { refs, quote: typeof rawAnchor.quote === 'string' ? rawAnchor.quote : '' };
    if (rawAnchor.places && typeof rawAnchor.places === 'object' && !Array.isArray(rawAnchor.places)) {
      const cleanPlace = (p) => {
        if (!p || typeof p !== 'object' || Array.isArray(p)) return null;
        const entry = {};
        if (Number.isInteger(p.at) && p.at >= 0) entry.at = p.at;
        if (typeof p.quote === 'string' && p.quote.trim()) entry.quote = p.quote.trim().slice(0, 4000);
        if (typeof p.question === 'string' && p.question.trim()) entry.question = p.question.trim().slice(0, 1000);
        return Object.keys(entry).length > 0 ? entry : null;
      };
      const places = {};
      for (const r of refs) {
        const rawP = rawAnchor.places[r];
        if (Array.isArray(rawP)) {
          const list = rawP.map(cleanPlace).filter(Boolean).slice(0, 4);
          if (list.length > 0) places[r] = list.length === 1 ? list[0] : list;
        } else {
          const one = cleanPlace(rawP);
          if (one) places[r] = one;
        }
      }
      if (Object.keys(places).length > 0) out.places = places;
    }
    return out;
  }
  const ref = resolveAnchorRef(rawAnchor);
  const out = {
    ref: ref || null,
    quote: typeof rawAnchor.quote === 'string' ? rawAnchor.quote : '',
  };
  if (rawAnchor.blockRefs !== undefined) out.blockRefs = Array.isArray(rawAnchor.blockRefs) ? rawAnchor.blockRefs : [];
  if (rawAnchor.chosen === true && out.quote) out.chosen = true;
  if (Number.isInteger(rawAnchor.start)) out.start = rawAnchor.start;
  if (Number.isInteger(rawAnchor.end)) out.end = rawAnchor.end;
  if (typeof rawAnchor.textId === 'string' && rawAnchor.textId.trim()) out.textId = rawAnchor.textId.trim();
  if (rawAnchor.block !== undefined && rawAnchor.block !== null && String(rawAnchor.block).trim()) {
    out.block = String(rawAnchor.block).trim();
  }
  if (typeof rawAnchor.workId === 'string' && rawAnchor.workId.trim()) out.workId = rawAnchor.workId.trim();
  if (!out.ref && !out.quote) return null;
  return out;
}

// A reopened question may arrive from a window that only knows its first address.
function threadAnchor(raw, thread) {
  const kept = thread?.anchor, incoming = normalizeAnchorInput(raw);
  if (!incoming) return kept || null;
  if (kept && resolveAnchorRef(kept) === incoming.ref && (!incoming.quote || incoming.quote === kept.quote)) {
    return { ...kept, ...incoming, quote: kept.quote, ...(kept.blockRefs && { blockRefs: kept.blockRefs }) };
  }
  return incoming;
}

function splitParagraphs(text) {
  const cleaned = String(text || '').replace(/\r\n/g, '\n').trim();
  if (!cleaned) return [];
  const parts = cleaned.split(/\n\s*\n+/).map((p) => p.trim()).filter(Boolean);
  return parts.length > 0 ? parts : [cleaned];
}

export function makeGloss(paragraphs) {
  const firstPara = (paragraphs[0] || '').replace(/[*_`#]+/g, '').replace(/\s+/g, ' ').trim();
  if (!firstPara) return '';
  const sentMatch = firstPara.match(/^(.+?[.!?])(?:\s|$)/);
  const candidate = sentMatch ? sentMatch[1].trim() : firstPara;
  const words = candidate.split(/\s+/).filter(Boolean);
  return words.length <= 40 ? words.join(' ') : words.slice(0, 39).join(' ') + '…';
}

export async function loadAnchorContextBlocks(archiveDir, anchor) {
  if (!anchor || typeof anchor !== 'object') return { workId: null, title: null, workTitle: null, anchorLeftOutItem: null, blocks: [] };
  const gathered = await gatherContext(archiveDir, { mode: 'ask', anchor, filterPriorTurns: filterPriorTurnsForPrivacy });
  return {
    workId: gathered.workId || null,
    title: gathered.title || null,
    workTitle: gathered.bookTitle || gathered.manuscriptTitle || null,
    anchorLeftOutItem: gathered.anchorLeftOutItem || null,
    blocks: gathered.blocks || [],
  };
}

export const nextThreadId = (archiveDir) => newId(archiveDir, 's', 'summons');

export async function saveThreadRecord(archiveDir, thread) {
  const dest = safeResolve(archiveDir, 'summons', `${thread.id}.json`);
  await atomicWriteJson(dest, thread);
  return thread;
}

/** An answer that nobody is writing was broken off: the app ended before it could say so. Where two answer, one run writes both. */
function brokenOff(archiveDir, { id, two }, turn) {
  if (turn.status !== 'streaming') return false;
  const run = activeRuns.get(runKey(archiveDir, id));
  return Array.isArray(two) ? !run : !(turn.id && run?.turnId === turn.id);
}

function hydrateThread(archiveDir, raw) {
  if (!raw || typeof raw !== 'object') return null;
  const turns = (Array.isArray(raw.turns) ? raw.turns.filter(Boolean) : [])
    .map((t) => (brokenOff(archiveDir, raw, t) ? { ...t, status: 'stopped' } : t));
  // Upgrade legacy single-turn summons records on read without breaking shape.
  if (turns.length === 0 && (raw.prompt || (Array.isArray(raw.response) && raw.response.length > 0))) {
    const at = raw.createdAt || (raw.date ? `${raw.date}T00:00:00.000Z` : new Date().toISOString());
    if (raw.prompt) {
      turns.push({ id: 'turn-1', by: 'you', text: raw.prompt, at, status: 'done' });
    }
    const respText = Array.isArray(raw.response) ? raw.response.join('\n\n') : String(raw.response || '');
    if (respText) {
      turns.push({ id: 'turn-2', by: raw.agent || 'claude', text: respText, at, status: 'done' });
    }
  }
  return {
    ...raw,
    turns,
    participants: Array.isArray(raw.participants)
      ? raw.participants
      : [...new Set(turns.map((t) => t.by).filter((b) => AGENT_IDS.includes(b)))],
    crux: raw.crux && typeof raw.crux === 'object' ? raw.crux : null,
  };
}

export async function getConversation(archiveDir, id) {
  if (typeof id !== 'string' || !/^s-\d+$/i.test(id.trim())) return null;
  const cleanId = id.trim().toLowerCase();
  const filePath = safeResolve(archiveDir, 'summons', `${cleanId}.json`);
  const raw = await readJsonIfExists(filePath, null);
  return hydrateThread(archiveDir, raw);
}

export async function listConversations(archiveDir, { anchorRef = null, limit = 50 } = {}) {
  const summonsDir = safeResolve(archiveDir, 'summons');
  const files = await fs.readdir(summonsDir).catch(() => []);
  const out = [];
  for (const f of files.filter((x) => /^s-\d+\.json$/.test(x))) {
    const raw = await readJsonIfExists(safeResolve(summonsDir, f), null);
    const thread = hydrateThread(archiveDir, raw);
    if (!thread) continue;
    if (anchorRef) {
      const aRef = thread.anchor?.ref || '';
      const aRefs = Array.isArray(thread.anchor?.refs) ? thread.anchor.refs : [];
      const matches = aRef === anchorRef || aRef.startsWith(`${anchorRef}:`) || aRefs.includes(anchorRef);
      if (!matches) continue;
    }
    out.push(thread);
  }
  out.sort((a, b) => String(b.updatedAt || b.date || '').localeCompare(String(a.updatedAt || a.date || '')));
  const cap = Math.max(1, Math.min(500, Number(limit) || 50));
  return out.slice(0, cap);
}

export function isConversationRunning(archiveDir, threadId) {
  return typeof threadId === 'string' && activeRuns.has(runKey(archiveDir, threadId));
}

/**
 * Move a conversation file from summons/ to trash/summons/ so it can be restored (Undo).
 * Refuses with 409 while an answer is currently being written on that conversation.
 */
export async function deleteConversation(archiveDir, id) {
  const cleanId = typeof id === 'string' ? id.trim().toLowerCase() : '';
  if (!/^s-\d+$/.test(cleanId)) {
    throw httpError(404, `Conversation "${id}" not found.`);
  }
  if (isConversationRunning(archiveDir, cleanId)) {
    throw httpError(409, 'This conversation is currently writing an answer. Stop it before removing.');
  }

  const resolvedArchiveDir = path.resolve(archiveDir);
  return withArchiveLock(resolvedArchiveDir, 'summons', async () => {
    if (isConversationRunning(archiveDir, cleanId)) {
      throw httpError(409, 'This conversation is currently writing an answer. Stop it before removing.');
    }
    const filePath = safeResolve(resolvedArchiveDir, 'summons', `${cleanId}.json`);
    const raw = await readJsonIfExists(filePath, null);
    if (!raw) {
      throw httpError(404, `Conversation "${cleanId}" not found.`);
    }
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const trashPath = safeResolve(resolvedArchiveDir, 'trash', 'summons', `${stamp}-${cleanId}.json`);
    await atomicWriteJson(trashPath, {
      deletedAt: new Date().toISOString(),
      id: cleanId,
      conversation: raw,
    });
    wrote(filePath);
    await fs.unlink(filePath);
    return { ok: true, id: cleanId, trashPath };
  });
}

/**
 * Restore a previously trashed conversation back into summons/.
 */
export async function restoreConversation(archiveDir, id) {
  const cleanId = typeof id === 'string' ? id.trim().toLowerCase() : '';
  if (!/^s-\d+$/.test(cleanId)) {
    throw httpError(404, `Conversation "${id}" not found.`);
  }

  const resolvedArchiveDir = path.resolve(archiveDir);
  return withArchiveLock(resolvedArchiveDir, 'summons', async () => {
    const destPath = safeResolve(resolvedArchiveDir, 'summons', `${cleanId}.json`);
    const existing = await readJsonIfExists(destPath, null);
    if (existing) {
      return hydrateThread(archiveDir, existing);
    }

    const trashDir = safeResolve(resolvedArchiveDir, 'trash', 'summons');
    const files = await fs.readdir(trashDir).catch(() => []);
    const suffix = `-${cleanId}.json`;
    const matching = files.filter((f) => f.endsWith(suffix)).sort().reverse();
    for (const fname of matching) {
      const snapPath = safeResolve(trashDir, fname);
      const snap = await readJsonIfExists(snapPath, null);
      if (!snap || !snap.conversation || typeof snap.conversation !== 'object') continue;
      const record = { ...snap.conversation, id: cleanId };
      await atomicWriteJson(destPath, record);
      await fs.unlink(snapPath).catch(() => {});
      return hydrateThread(archiveDir, record);
    }

    throw httpError(404, `Conversation "${cleanId}" not found in archive or trash.`);
  });
}

/**
 * Stop an in-flight conversation stream cleanly. Kills the CLI process tree.
 */
export function stopConversation(archiveDir, threadId) {
  const active = activeRuns.get(runKey(archiveDir, threadId));
  if (!active) return { stopped: false };
  active.controller.abort();
  return { stopped: true, threadId, turnId: active.turnId, runId: active.runId };
}

function parseCruxResponse(raw) {
  const txt = String(raw || '').trim();
  if (!txt) return null;
  const fenced = txt.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : txt;
  try {
    const parsed = JSON.parse(candidate);
    if (parsed && typeof parsed === 'object') {
      return typeof parsed.crux === 'string' && parsed.crux.trim() ? parsed.crux.trim() : null;
    }
  } catch {
    const start = candidate.indexOf('{');
    const end = candidate.lastIndexOf('}');
    if (start !== -1 && end > start) {
      try {
        const parsed = JSON.parse(candidate.slice(start, end + 1));
        if (parsed && typeof parsed === 'object') {
          return typeof parsed.crux === 'string' && parsed.crux.trim() ? parsed.crux.trim() : null;
        }
      } catch {}
    }
  }
  return null;
}

const ARCHIVE_REF_IN_TEXT_RE = /\b(?:w|t|h|a|ms)-[a-z0-9][a-z0-9:/_-]*\b|\b(?:cl|cx|ag)-[uihr]-\d+\b|note:[^\s\]"'`<>),;]+/gi;
const QUOTED_IN_TEXT_RE = /(?:["“]([^"”\n]{12,400})["”]|‘([^’\n]{12,400})’|(?:^|[\s([—–-])'([^'\n]{12,400})'(?=[\s.,;:!?)\]]|$))/g;

function normalizeMatchText(s) {
  return String(s || '').replace(/\s+/g, ' ').trim().toLowerCase();
}

function stripFrontMatter(md) {
  return String(md || '').replace(/^---[\r\n][\s\S]*?[\r\n]---[\r\n]*/, '');
}

function findExcludedRefInText(text, exclusions, archiveMap, at) {
  if (!text || typeof text !== 'string') return null;
  for (const m of text.matchAll(ARCHIVE_REF_IN_TEXT_RE)) {
    const ref = m[0].replace(/[.,;:!?)]+$/, '');
    if (!ref) continue;
    const hit = matchKept(exclusions, ref, { at }, archiveMap);
    if (hit) return { ref, hit };
  }
  return null;
}

function findExcludedRefInValue(val, exclusions, archiveMap, at, depth = 0) {
  if (val == null || depth > 4) return null;
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (/^(?:(?:w|t|h|a|ms)-|note:|note-folder:|(?:cl|cx|ag)-[uihr]-\d+)/i.test(trimmed)) {
      const hit = matchKept(exclusions, trimmed, { at }, archiveMap);
      if (hit) return { ref: trimmed, hit };
    }
    return null;
  }
  if (Array.isArray(val)) {
    for (const item of val) {
      const found = findExcludedRefInValue(item, exclusions, archiveMap, at, depth + 1);
      if (found) return found;
    }
    return null;
  }
  if (typeof val === 'object') {
    for (const v of Object.values(val)) {
      const found = findExcludedRefInValue(v, exclusions, archiveMap, at, depth + 1);
      if (found) return found;
    }
  }
  return null;
}

function extractTurnQuotes(turnText) {
  const quotes = [];
  for (const m of String(turnText || '').matchAll(QUOTED_IN_TEXT_RE)) {
    const q = normalizeMatchText(m[1] || m[2] || m[3] || '');
    if (q.length >= 12) quotes.push(q);
  }
  return quotes;
}

/**
 * Stream-check candidate turns against excluded archive sources one file at a time (no cap on
 * book length or exclusion count, and supports all `all:*` scope switches while honoring allow
 * overrides). Mutates `matchesByIdx` with the first excluded source matched for each turn index.
 */
async function scanTurnsAgainstExcludedSources(archiveDir, exclusions, archiveMap, outboundRecords, candidates, matchesByIdx) {
  if (candidates.length === 0) return;

  const remaining = new Set(candidates);
  const fromBook = (ref, hit, blocks) => {
    const text = [], figures = [];
    for (const b of blocks) {
      const words = extractBlockText(b);
      if (!words) continue;
      text.push(words);
      if (b.kind !== 'image' && b.kind !== 'table') continue;
      const rows = words.split(/\n+/);
      for (const [i, row] of rows.entries()) {
        figures.push(row);
        if (i && row.length < 12) figures.push(rows[i - 1] + ' ' + row);
      }
    }
    return testRawChunks(ref, hit, text) || testRawChunks(ref, hit, figures, undefined, 12);
  };

  // Words are the same whatever stands around them: a mark that was sent is written down as `Quote: "…"`.
  const bare = (s) => s.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
  // open: gives words that may be sent, normalized; what a turn has in common with them is nothing private.
  const testRawChunks = (ref, hit, rawChunks, open = () => '', minimum = 20) => {
    if (remaining.size === 0 || !rawChunks || rawChunks.length === 0) return remaining.size === 0;
    const chunks = [];
    for (const c of rawChunks) {
      const norm = normalizeMatchText(c);
      if (norm.length >= 12) chunks.push(norm);
    }
    if (chunks.length === 0) return false;
    const fullText = chunks.join(' ');
    const isOpen = (words) => { const its = bare(words); return !!its && open().includes(its); };

    for (const cand of [...remaining]) {
      let matched = false;
      if (cand.quotes.length > 0) {
        for (const q of cand.quotes) {
          if (fullText.includes(q) && !isOpen(q)) { matched = true; break; }
        }
      }
      if (!matched) {
        for (const chunk of chunks) {
          if ((chunk.length >= minimum || cand.normTurn === chunk) && cand.normTurn.includes(chunk) && !isOpen(chunk)) {
            matched = true;
            break;
          }
          if (chunk.length > 80) {
            for (const sent of chunk.split(/(?<=[.!?])\s+/)) {
              if (sent.length >= 24 && cand.normTurn.includes(sent) && !isOpen(sent)) {
                matched = true;
                break;
              }
            }
            if (matched) break;
          }
        }
      }
      if (matched) {
        matchesByIdx.set(cand.idx, { ref, hit });
        remaining.delete(cand);
      }
    }
    return remaining.size === 0;
  };

  // The words you marked are the book's. With all your notes closed and nothing else, they are as open as the rest of the book, and
  // only what you wrote beside them is held back. Closing the paragraph, the chapter, the book or this very mark closes them too.
  const otherRules = { ...exclusions, items: (exclusions?.items || []).filter((x) => x.ref !== 'all:notes') };
  const openWords = (row, ref, workId, textId) => {
    if (typeof row?.quote !== 'string' || !row.quote.trim() || matchExclusion(otherRules, ref, { workId, textId, kind: 'note' }, archiveMap)) return '';
    const inPart = typeof row.target === 'string' && row.target.includes(':');
    // A mark on a whole chapter does not say which paragraph its words are from: none of that book may be closed.
    const inBook = (rule) => { const its = archiveMap?.textToWork?.get(rule.split(':')[0]); return its ? its === workId : /^[tp]-/.test(rule); };
    const shut = inPart ? passageRule(row, id => matchExclusion(otherRules, id, { workId, textId }, archiveMap)) : otherRules.items.some((x) => inBook(x.ref));
    return shut ? '' : normalizeMatchText(row.quote);
  };
  const marks = new Map(); // book → what you marked in it, by its id
  const markOf = async (id, workId) => {
    if (!marks.has(workId)) {
      const raw = await fs.readFile(safeResolve(archiveDir, 'notes', `${workId}.jsonl`), 'utf8').catch(() => ''), byId = new Map();
      for (const line of raw.split(/\r?\n/)) { try { const row = JSON.parse(line); if (typeof row?.id === 'string') byId.set(row.id, row); } catch {} }
      marks.set(workId, byId);
    }
    return marks.get(workId).get(id) || null;
  };

  // 1. Check texts from any prior outbound items that are now excluded.
  for (const rec of outboundRecords) {
    if (remaining.size === 0) return;
    if (!Array.isArray(rec?.items)) continue;
    for (const it of rec.items) {
      if (!it || it.kind === 'conversation-turn' || it.kind === 'conversation-question' || it.kind === 'archive-context') continue;
      const hit = matchKept(exclusions, it.ref || '', { workId: it.workId, kind: it.kind, sent: it, at: rec.at }, archiveMap);
      if (hit && typeof it.text === 'string' && it.text.trim()) {
        const book = hit.ref === 'all:notes' && archiveMap?.annotationToWork?.get(it.ref)?.workId;
        const row = book ? await markOf(it.ref, book).catch(() => null) : null;
        if (testRawChunks(it.ref || it.workId || hit.ref, hit, it.text.split(/\n+/), row ? () => openWords(row, it.ref, book, row.textId || null) : undefined)) return;
      }
    }
  }

  // Many small files, read some at a time: one after the other, a few thousand notes keep every question waiting.
  const inTurn = async (files, look) => {
    for (let i = 0; i < files.length && remaining.size > 0; i += 64) {
      const some = files.slice(i, i + 64);
      const texts = await Promise.all(some.map((x) => fs.readFile(x.full, 'utf8').catch(() => '')));
      if (some.some((x, n) => texts[n] && look(x, texts[n]))) return;
    }
  };
  const notesRoot = safeResolve(archiveDir, 'memory', 'notes'), notesRead = new Map();
  const scannedNoteFolders = new Set(), copiesIn = new Set(), foldersRead = new Map();
  let scannedAllNotes = false;
  let scannedAllAnnotations = false;
  let scannedAllMemories = false;
  let scannedAllManuscripts = false;
  let scannedAllAgentMemory = false;

  const scanLinkedNotesDir = async (folderRel, ex) => {
    const key = folderRel || '.';
    if (scannedAllNotes || scannedNoteFolders.has(key)) return remaining.size === 0;
    scannedNoteFolders.add(key);
    if (key === '.') scannedAllNotes = true;
    const rootDir = folderRel && folderRel !== '.'
      ? safeResolve(archiveDir, 'memory', 'notes', folderRel)
      : notesRoot;
    const queue = [rootDir], kept = [];
    const look = () => inTurn(kept.splice(0), (x, text) => testRawChunks(x.noteRef, x.hit, stripFrontMatter(text).split(/\n+/)));
    while (queue.length > 0 && remaining.size > 0) {
      const cur = queue.shift();
      const entries = await fs.readdir(cur, { withFileTypes: true }).catch(() => []);
      for (const ent of entries) {
        const full = path.join(cur, ent.name);
        if (ent.isDirectory()) {
          if (!ent.name.startsWith('.')) queue.push(full);
        } else if (ent.isFile() && /\.(?:md|markdown|txt)$/i.test(ent.name)) {
          const relNote = path.relative(notesRoot, full).split(path.sep).join('/');
          const noteRef = `note:${relNote}`;
          const hit = matchExclusion(exclusions, noteRef, { kind: 'linked-note' }, archiveMap);
          if (hit) kept.push({ full, noteRef, hit });
        }
      }
      if (kept.length >= 64) await look();
    }
    await look();
    return remaining.size === 0;
  };

  const scanBookAnnotations = async (ex, { targetAnnotationId = null, targetWorkId = null, targetTextId = null } = {}) => {
    if (!targetAnnotationId && !targetWorkId && !targetTextId && scannedAllAnnotations) return remaining.size === 0;
    if (!targetAnnotationId && !targetWorkId && !targetTextId) scannedAllAnnotations = true;
    const notesDir = safeResolve(archiveDir, 'notes');
    let fileNames;
    if (targetWorkId) {
      fileNames = [`${targetWorkId}.jsonl`];
    } else {
      fileNames = (await fs.readdir(notesDir).catch(() => [])).filter((f) => f.endsWith('.jsonl'));
    }
    for (const fname of fileNames) {
      if (remaining.size === 0) return true;
      const fallbackWorkId = fname.replace(/\.jsonl$/i, '');
      const notesPath = safeResolve(notesDir, fname);
      const raw = await fs.readFile(notesPath, 'utf8').catch(() => '');
      if (!raw) continue;
      for (const line of raw.split(/\r?\n/)) {
        if (!line.trim()) continue;
        let row;
        try { row = JSON.parse(line); } catch { continue; }
        if (!row || typeof row !== 'object') continue;
        if (targetAnnotationId && row.id !== targetAnnotationId && !noteIdsBefore(String(row.id)).includes(targetAnnotationId)) continue;
        const rowTextId = row.textId || (typeof row.target === 'string' && row.target.startsWith('t-') ? row.target.split(':')[0] : null);
        if (targetTextId && rowTextId !== targetTextId) continue;
        const workId = row.workId || fallbackWorkId;
        const annRef = row.id || workId;
        const hit = matchExclusion(exclusions, annRef, { workId, textId: rowTextId, kind: 'note', annotation: row }, archiveMap);
        if (!hit) continue;
        const parts = [row.note, row.quote].filter((s) => typeof s === 'string' && s.trim());
        if (parts.length > 0 && testRawChunks(annRef, hit || ex, parts.flatMap((p) => p.split(/\n+/)), () => openWords(row, annRef, workId, rowTextId))) return true;
      }
    }
    return remaining.size === 0;
  };

  const scanManuscriptChapters = async (msId, chapterFilter, ex) => {
    const msDir = safeResolve(archiveDir, 'manuscripts', msId);
    const meta = await readJsonIfExists(safeResolve(msDir, 'manuscript.json'), null);
    const targets = [];
    const seenPaths = new Set();

    const addTarget = (filePath, chNum) => {
      const resolved = path.resolve(filePath);
      if (seenPaths.has(`${resolved}\n${chNum}`)) return;
      seenPaths.add(`${resolved}\n${chNum}`);
      targets.push({ filePath: resolved, chNum });
    };

    // A chapter is closed under the number that the Studio shows, whatever its file is called.
    const top = await fs.readdir(msDir, { withFileTypes: true }).catch(() => []);
    const mdFiles = top.filter((d) => d.isFile() && d.name.toLowerCase().endsWith('.md')).map((d) => d.name)
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }));
    const numberOf = new Map(); // file name -> number
    const called = new Map(); // a name that a chapter's file has or had -> { name, numbers } of all that had it
    const namesOf = new Map(); // number -> the names that its file has or had
    const calls = (name, chNum) => {
      const key = name.normalize('NFC').toLowerCase();
      if (!called.has(key)) called.set(key, { name, numbers: new Set() });
      called.get(key).numbers.add(chNum);
      namesOf.set(chNum, [...(namesOf.get(chNum) || []), name]);
    };
    const nnOf = (ch) => (ch.n && Number.isInteger(Number(ch.n)) && Number(ch.n) >= 1 ? String(ch.n).padStart(2, '0') : null);
    const declared = (Array.isArray(meta?.chapters) ? meta.chapters : []).filter((ch) => ch && typeof ch === 'object');
    for (const ch of declared) {
      for (const name of [ch.file, ...(Array.isArray(ch.formerFiles) ? ch.formerFiles : [])]) {
        if (typeof name === 'string' && name && nnOf(ch)) calls(name, nnOf(ch));
      }
      const found = await findChapterFileOnDisk(msDir, ch, top, declared).catch(() => null);
      if (!found) continue;
      numberOf.set(found.file, nnOf(ch) || found.file.replace(/\.md$/i, ''));
      calls(found.file, numberOf.get(found.file));
      addTarget(found.fullPath, numberOf.get(found.file));
    }
    for (const u of await discoverUnlistedChapters(archiveDir, msId, msDir, declared, new Set(numberOf.keys()), mdFiles, typeof meta?.nextN === 'number' ? meta.nextN : 1).catch(() => [])) {
      numberOf.set(u.file, u.nn);
      calls(u.file, u.nn);
      addTarget(u.fullPath, u.nn);
    }

    // A copy belongs to every chapter that has or had the name it was made from, whether that file is still there or not,
    // and the one of a copy to those of that copy. What was kept from Obsidian goes by its number too. When a copy has become
    // a chapter, only the names that its file had before say so.
    const names = [...new Set([...mdFiles, ...[...called.values()].map((c) => c.name)])];
    const numbersOfCopy = (name, seen = new Set()) => {
      if (seen.has(name)) return [];
      seen.add(name);
      const kept = isKeptFromObsidian(name);
      const from = [originalNameOf(name), kept && besideWhichKept(name), copyOfChapter(name, names)?.originalName].filter((f) => f && f !== name);
      const n = kept && numberInName(besideWhichKept(name));
      const before = numbersOfName(name).flatMap((nn) => namesOf.get(nn) || []);
      return [...(n ? [String(n).padStart(2, '0')] : []), ...from.flatMap((f) => [...numbersOfName(f), ...numbersOfCopy(f, seen)]), ...before.flatMap((f) => numbersOfCopy(f, seen))];
    };
    const numbersOfName = (name) => [...(called.get(name.normalize('NFC').toLowerCase())?.numbers || [])];

    // The rest is no chapter, but may hold the words of one: another version of it, what a rename left, and the files in an old
    // chapters/. A copy that is shown as a chapter, because the first has another name by now, is its own and that one's.
    for (const dir of [msDir, safeResolve(msDir, 'chapters')]) {
      const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
      for (const ent of entries) {
        if (!ent.isFile() || !ent.name.toLowerCase().endsWith('.md') || /^readme\.md$/i.test(ent.name)) continue;
        const shown = dir === msDir && numberOf.has(ent.name);
        const its = dir === msDir ? [...(shown ? [] : numbersOfName(ent.name)), ...numbersOfCopy(ent.name)] : [];
        const numMatch = /^(\d+)/.exec(ent.name);
        if (!its.length && !shown) its.push(numMatch ? numMatch[1].padStart(2, '0') : ent.name.replace(/\.md$/i, ''));
        for (const chNum of its) addTarget(path.join(dir, ent.name), chNum);
      }
    }

    for (const { filePath, chNum } of targets) {
      if (remaining.size === 0) return true;
      if (chapterFilter && chNum !== chapterFilter && String(Number(chNum)) !== String(Number(chapterFilter))) continue;
      const chRef = `${msId}/${chNum}`;
      const hit = matchExclusion(exclusions, chRef, { manuscriptId: msId, kind: 'chapter' }, archiveMap);
      if (!hit) continue;
      const content = stripFrontMatter(await fs.readFile(filePath, 'utf8').catch(() => ''));
      if (content && testRawChunks(chRef, hit || ex, content.split(/\n+/))) return true;
    }
    return remaining.size === 0;
  };

  const scanHumanMemories = async (ex, targetId = null) => {
    if (!targetId && scannedAllMemories) return remaining.size === 0;
    if (!targetId) scannedAllMemories = true;
    const yoursDir = safeResolve(archiveDir, 'memory', 'yours');
    const files = (await fs.readdir(yoursDir).catch(() => [])).filter((f) => f.endsWith('.md'));
    const idOf = new Map([...(archiveMap?.entries?.given || [])].map(([id, { file }]) => [file, id]));
    for (const fname of files) {
      if (remaining.size === 0) return true;
      const raw = await fs.readFile(safeResolve(yoursDir, fname), 'utf8').catch(() => '');
      if (!raw) continue;
      const idMatch = /^id:\s*["']?([^"'\r\n]+?)["']?\s*$/m.exec(raw);
      const memId = idOf.get(fname) || (idMatch ? idMatch[1].trim() : fname.replace(/\.md$/i, ''));
      const hit = matchExclusion(exclusions, memId, { kind: 'memory' }, archiveMap);
      if (!hit || (targetId && hit.ref !== targetId)) continue;
      const body = stripFrontMatter(raw);
      if (body && testRawChunks(memId, hit, body.split(/\n+/))) return true;
    }
    return remaining.size === 0;
  };

  const scanAgentMemory = async (ex, targetId = null) => {
    if (!targetId && scannedAllAgentMemory) return remaining.size === 0;
    if (!targetId) scannedAllAgentMemory = true;
    const agentsDir = safeResolve(archiveDir, 'memory', 'agents');
    const dirs = await fs.readdir(agentsDir, { withFileTypes: true }).catch(() => []);
    for (const d of dirs) {
      if (remaining.size === 0) return true;
      if (!d.isDirectory()) continue;
      const files = (await fs.readdir(safeResolve(agentsDir, d.name)).catch(() => [])).filter((f) => f.endsWith('.jsonl'));
      for (const fname of files) {
        if (remaining.size === 0) return true;
        const raw = await fs.readFile(safeResolve(agentsDir, d.name, fname), 'utf8').catch(() => '');
        if (!raw) continue;
        for (const line of raw.split(/\r?\n/)) {
          if (!line.trim()) continue;
          let entry;
          try { entry = JSON.parse(line); } catch { continue; }
          if (!entry || typeof entry !== 'object') continue;
          if (targetId && entry.id !== targetId) continue;
          const memRef = entry.id || d.name;
          const hit = matchExclusion(exclusions, memRef, { kind: 'agent-memory' }, archiveMap);
          if (!hit) continue;
          const parts = [
            entry.claim,
            entry.note,
            entry.reply?.text,
            ...(Array.isArray(entry.evidence) ? entry.evidence.map((ev) => ev?.quote) : []),
          ].filter((s) => typeof s === 'string' && s.trim());
          if (parts.length > 0 && testRawChunks(memRef, hit || ex, parts.flatMap((p) => p.split(/\n+/)))) return true;
          if (targetId) return remaining.size === 0;
        }
      }
    }
    return remaining.size === 0;
  };

  // 2. Stream-scan ALL excluded items (no item cap and no total byte cap).
  const allItems = Array.isArray(exclusions?.items) ? exclusions.items : [];
  for (const ex of allItems) {
    if (remaining.size === 0) return;
    const ref = typeof ex?.ref === 'string' ? wholeRef(ex.ref) : '';
    if (!ref) continue;

    try {
      if (ref === 'all:linked-notes') {
        if (await scanLinkedNotesDir('.', ex)) return;
      } else if (ref === 'all:notes') {
        if (await scanLinkedNotesDir('.', ex)) return;
        if (await scanBookAnnotations(ex)) return;
      } else if (ref === 'all:memory') {
        if (await scanHumanMemories(ex)) return;
        if (await scanLinkedNotesDir('.', ex)) return;
      } else if (ref === 'all:manuscripts') {
        if (!scannedAllManuscripts) {
          scannedAllManuscripts = true;
          const msRoot = safeResolve(archiveDir, 'manuscripts');
          const dirs = await fs.readdir(msRoot, { withFileTypes: true }).catch(() => []);
          for (const d of dirs) {
            if (!d.isDirectory()) continue;
            if (await scanManuscriptChapters(d.name, null, ex)) return;
          }
        }
      } else if (ref === 'all:agent-memory') {
        if (await scanAgentMemory(ex)) return;
      } else if (ref.startsWith('w-')) {
        const textDir = safeResolve(archiveDir, 'books', ref, 'text');
        const files = (await fs.readdir(textDir).catch(() => [])).filter((f) => f.endsWith('.json'));
        for (const fname of files) {
          if (remaining.size === 0) return;
          const doc = await readJsonIfExists(safeResolve(textDir, fname), null);
          if (!doc || !Array.isArray(doc.blocks)) continue;
          const chapterHit = doc.id
            ? matchExclusion(exclusions, doc.id, { workId: ref, textId: doc.id, kind: 'text' }, archiveMap)
            : ex;
          if (!chapterHit) continue;
          if (fromBook(doc.id || ref, chapterHit, doc.blocks)) return;
        }
        // Also scan margin notes attached to this excluded book (stored in notes/<workId>.jsonl).
        if (await scanBookAnnotations(ex, { targetWorkId: ref })) return;
      } else if (ref.startsWith('t-') || (!/^(?:note|note-folder|all):|^(?:w|ms|h|a)-/.test(ref) && archiveMap?.textToWork?.has(ref.split(/[:#]/)[0]))) {
        const [textId, blockPart] = ref.split(/[:#]/);
        const workId = archiveMap?.textToWork?.get(textId) || null;
        if (workId) {
          const textDir = safeResolve(archiveDir, 'books', workId, 'text');
          const files = (await fs.readdir(textDir).catch(() => [])).filter((f) => f.endsWith('.json'));
          for (const fname of files) {
            const doc = await readJsonIfExists(safeResolve(textDir, fname), null);
            if (!doc || doc.id !== textId || !Array.isArray(doc.blocks)) continue;
            const blocks = blockPart
              ? doc.blocks.filter((b, i) => b && (b.id === ref || String(b.n) === blockPart || String(i + 1) === blockPart))
              : doc.blocks;
            if (fromBook(ref, ex, blocks)) return;
            break;
          }
          if (await scanBookAnnotations(ex, { targetWorkId: workId, targetTextId: textId })) return;
        }
      } else if (ref.startsWith('note:')) {
        const hit = matchExclusion(exclusions, ref, { kind: 'linked-note' }, archiveMap);
        if (hit) {
          for (const its of await closedBy(archiveDir, ref, exclusions, notesRead)) {
            const content = stripFrontMatter(await fs.readFile(safeResolve(notesRoot, its), 'utf8').catch(() => ''));
            if (content && testRawChunks(ref, hit, content.split(/\n+/))) return;
          }
        }
        // The copies a sync program makes of a note are as private as it is, and may hold other words.
        for (const folder of await onDisk(notesRoot, path.posix.dirname(ref.slice('note:'.length)), foldersRead)) {
          if (copiesIn.has(folder)) continue;
          copiesIn.add(folder);
          const copies = [];
          for (const name of await fs.readdir(safeResolve(notesRoot, folder || '.')).catch(() => [])) {
            const its = folder ? `${folder}/${name}` : name, shut = originalsOfNote(its).length && matchExclusion(exclusions, `note:${its}`, { kind: 'linked-note' }, archiveMap);
            if (shut) copies.push({ full: safeResolve(notesRoot, its), noteRef: `note:${its}`, hit: shut });
          }
          await inTurn(copies, (x, text) => testRawChunks(x.noteRef, x.hit, stripFrontMatter(text).split(/\n+/)));
          if (remaining.size === 0) return;
        }
      } else if (ref.startsWith('note-folder:')) {
        for (const its of await closedBy(archiveDir, ref, exclusions, notesRead)) if (await scanLinkedNotesDir(its, ex)) return;
      } else if (ref.startsWith('h-')) {
        if (await scanHumanMemories(ex, ref)) return;
      } else if (ref.startsWith('ms-')) {
        const [msId, chapterFilter] = ref.split('/');
        if (await scanManuscriptChapters(msId, chapterFilter || null, ex)) return;
      } else if (ref.startsWith('a-')) {
        if (await scanBookAnnotations(ex, { targetAnnotationId: ref })) return;
      } else if (/^(?:cl|cx|ag)-[uihr]-\d+$/i.test(ref)) {
        if (await scanAgentMemory(ex, ref)) return;
      }
    } catch {
      // Best-effort scan of excluded source text.
    }
  }
}

function compactTurnAnchor(anchor) {
  if (!anchor || typeof anchor !== 'object') return null;
  const out = {};
  if (typeof anchor.ref === 'string' && anchor.ref.trim()) out.ref = anchor.ref.trim();
  if (typeof anchor.workId === 'string' && anchor.workId.trim()) out.workId = anchor.workId.trim();
  if (typeof anchor.textId === 'string' && anchor.textId.trim()) out.textId = anchor.textId.trim();
  if (Array.isArray(anchor.refs) && anchor.refs.length > 0) {
    const refs = anchor.refs.filter((r) => typeof r === 'string' && r.trim());
    if (refs.length > 0) out.refs = refs;
  }
  if (Array.isArray(anchor.blockRefs) && anchor.blockRefs.length > 0) {
    const blockRefs = anchor.blockRefs.filter((r) => typeof r === 'string' && r.trim());
    if (blockRefs.length > 0) out.blockRefs = blockRefs;
  }
  // Several entries can have one day: the words asked about show which of them it was.
  if (/^h-\d{4}-/.test(out.ref || '') && typeof anchor.quote === 'string' && anchor.quote.trim()) out.quote = anchor.quote;
  return Object.keys(out).length > 0 ? out : null;
}

/** Answers that were told what you say a work is after and would not be told all of that today: Map(place in the list -> what holds it back). */
async function aimsNoLongerTold(archiveDir, list, records) {
  const sent = new Map(records.map((r) => [r.id, r])), known = new Map(), out = new Map();
  for (const [idx, pt] of list.entries()) {
    const unknown = Boolean(pt?.knows?.items?.some((i) => i?.kind === 'after' && i.unknown));
    const rec = !unknown && pt?.outboundId && sent.get(pt.outboundId), told = ((rec || pt?.knows)?.items || []).filter((i) => i?.kind === 'after' && i.ref);
    for (const { ref, text } of told) {
      const key = `${ref}\n${rec ? text : ''}`;
      // Without the record of what went out nobody knows what it was told.
      if (!known.has(key)) known.set(key, Boolean(rec) && await afterStands(archiveDir, ref.replace(/:after$/, ''), text).catch(() => false));
      if (!known.get(key)) out.set(idx, { ref, hit: { ref, label: 'What it is after', reason: 'It was told what you no longer say this is after.' } });
    }
  }
  return out;
}

/**
 * Reusable per-request gate context for `filterPriorTurnsForPrivacy` / `mayTurnGoAlong`.
 */
export async function createPriorTurnAuditContext(archiveDir) {
  return createTurnGateContext(archiveDir);
}

/**
 * Single gate for earlier conversation turns across every surface and caller.
 * Evaluates each turn via `mayTurnGoAlong` against its flat `sources` list (no
 * cross-conversation walking), checks verbatim excluded quotes when exclusions exist,
 * and pairs dropped human questions with their answers.
 */
export async function filterPriorTurnsForPrivacy(
  archiveDir,
  threadOrId,
  turns = null,
  auditCtx = null,
  { asEarlierThread = false } = {}
) {
  const ctx = auditCtx || await createTurnGateContext(archiveDir);
  let thread = null;
  if (typeof threadOrId === 'string') {
    const cleanId = threadOrId.trim().toLowerCase();
    thread = await ctx.getThread(cleanId);
    if (!thread) {
      return {
        thread: null,
        allowed: [],
        excluded: [{
          ref: cleanId || 'conversation',
          matchedExclusion: cleanId || 'conversation',
          title: cleanId || 'Conversation',
          reason: 'Earlier conversation could not be read.',
        }],
        excludedIds: new Set(['*']),
        sourcesByTurnId: new Map(),
        unknownSinceByTurnId: new Map(),
        unreadable: true,
      };
    }
  } else if (threadOrId && typeof threadOrId === 'object') {
    thread = threadOrId;
  }

  const list = Array.isArray(turns) ? turns : (Array.isArray(thread?.turns) ? thread.turns : []);
  if (list.length === 0) {
    return {
      thread,
      allowed: [],
      excluded: [],
      excludedIds: new Set(),
      sourcesByTurnId: new Map(),
      unknownSinceByTurnId: new Map(),
      unreadable: false,
    };
  }

  const currentThreadId = typeof thread?.id === 'string' ? thread.id.trim().toLowerCase() : '';
  // An answer that was told what a work is after goes along only while it may be told all of that today, closed or left out or not.
  const ofManuscript = Boolean(
    (thread?.anchor?.workId && String(thread.anchor.workId).startsWith('ms-'))
    || (thread?.anchor?.ref && String(thread.anchor.ref).startsWith('ms-'))
    || list.some((pt) => pt?.anchor?.ref && String(pt.anchor.ref).startsWith('ms-'))
  ) && list.some((pt) => pt?.outboundId || pt?.knows);
  const outRes = ofManuscript ? await ctx.getOutbound().catch(() => null) : null;
  const outboundRecords = ofManuscript
    ? (Array.isArray(outRes?.records) ? outRes.records : await listOutbound(archiveDir, { limit: 1000 }).catch(() => []))
    : null;
  const toldOtherwise = ofManuscript ? await aimsNoLongerTold(archiveDir, list, outboundRecords) : new Map();
  const matchesByIdx = new Map();
  const sourcesByTurnId = new Map();
  const unknownSinceByTurnId = new Map();
  const textScanCandidates = [];

  for (let idx = 0; idx < list.length; idx++) {
    const pt = list[idx];
    if (!pt) continue;
    const verdict = await mayTurnGoAlong(ctx, thread, pt, {
      asEarlierThread,
      matchKeptFn: matchKept,
      findRefInTextFn: findExcludedRefInText,
      findRefInValueFn: findExcludedRefInValue,
    });
    if (!verdict.allowed) {
      matchesByIdx.set(idx, {
        ref: verdict.ref,
        hit: {
          ref: verdict.matchedExclusion,
          reason: verdict.reason,
          ...(verdict.leftOut ? { leftOut: verdict.leftOut } : {}),
        },
      });
    } else if (toldOtherwise.has(idx)) {
      matchesByIdx.set(idx, toldOtherwise.get(idx));
    } else {
      if (pt.id) {
        sourcesByTurnId.set(pt.id, verdict.sources || []);
        if (verdict.unknownSince) unknownSinceByTurnId.set(pt.id, verdict.unknownSince);
      }
      if (ctx.hasExclusions && pt.text) {
        const normTurn = normalizeMatchText(pt.text);
        if (normTurn.length >= 12) {
          textScanCandidates.push({ idx, pt, normTurn, quotes: extractTurnQuotes(pt.text) });
        }
      }
    }
  }

  // Verbatim/quoted text scan against excluded archive items (covers words copied directly into text).
  if (ctx.hasExclusions && textScanCandidates.length > 0) {
    const [archiveMap, outbound] = await Promise.all([ctx.getArchiveMap(), ctx.getOutbound()]);
    await scanTurnsAgainstExcludedSources(
      ctx.archiveDir,
      ctx.exclusions,
      archiveMap,
      outbound.records,
      textScanCandidates,
      matchesByIdx
    );
  }

  // Exchange pairing:
  // 1. If a human turn was excluded, drop its paired agent answer(s) too.
  // 2. If all finished/partial answers to an earlier human turn were excluded, drop that orphaned human turn too.
  const idxByTurnId = new Map();
  for (let idx = 0; idx < list.length; idx++) {
    if (list[idx]?.id) idxByTurnId.set(list[idx].id, idx);
  }
  let lastHumanIdx = -1;
  for (let idx = 0; idx < list.length; idx++) {
    const pt = list[idx];
    if (!pt) continue;
    if (pt.by === 'you') {
      lastHumanIdx = idx;
      continue;
    }
    if (matchesByIdx.has(idx)) continue;
    const pairedIdx = pt.replyTo && idxByTurnId.has(pt.replyTo) ? idxByTurnId.get(pt.replyTo) : lastHumanIdx;
    if (pairedIdx >= 0 && matchesByIdx.has(pairedIdx)) {
      matchesByIdx.set(idx, matchesByIdx.get(pairedIdx));
    }
  }
  for (let idx = 0; idx < list.length; idx++) {
    const pt = list[idx];
    if (!pt || pt.by !== 'you' || matchesByIdx.has(idx)) continue;
    let firstAnswerHit = null;
    let doneCount = 0;
    let allDoneExcluded = true;
    for (let j = idx + 1; j < list.length && list[j]?.by !== 'you'; j++) {
      const ans = list[j];
      if (!ans) continue;
      const counts = Array.isArray(thread?.two)
        ? true
        : (!ans.status || ans.status === 'done' || (ans.status === 'stopped' && Boolean(ans.text)));
      if (!counts) continue;
      doneCount += 1;
      const hit = matchesByIdx.get(j) || null;
      if (hit) firstAnswerHit ||= hit;
      else allDoneExcluded = false;
    }
    if (doneCount > 0 && allDoneExcluded && firstAnswerHit) {
      matchesByIdx.set(idx, firstAnswerHit);
    }
  }

  const allowed = [];
  const excluded = [];
  const excludedIds = new Set();

  for (let idx = 0; idx < list.length; idx++) {
    const pt = list[idx];
    if (!pt) continue;
    const turnRef = currentThreadId && pt.id ? `${currentThreadId}:${pt.id}` : (pt.id || 'turn');
    const match = matchesByIdx.get(idx) || null;
    if (match) {
      excludedIds.add(pt.id);
      if (pt.id) {
        sourcesByTurnId.delete(pt.id);
        unknownSinceByTurnId.delete(pt.id);
      }
      excluded.push({
        ref: turnRef,
        matchedExclusion: match.hit?.ref || match.ref,
        title: `${pt.by === 'you' ? 'Reader' : pt.by} (${pt.id})`,
        ...(match.hit?.leftOut ? { leftOut: match.hit.leftOut } : {}),
        reason: match.hit?.reason || `Earlier turn draws on private item (${match.hit?.label || match.ref}).`,
      });
    } else {
      allowed.push(pt);
    }
  }

  return { thread, allowed, excluded, excludedIds, sourcesByTurnId, unknownSinceByTurnId, unreadable: false };
}
filterPriorTurnsForPrivacy.createAuditContext = createPriorTurnAuditContext;

function findReusedPromptTurn(existingThread, { retry = false, retryTurnId = null, replyToTurn = null } = {}) {
  if (!existingThread || !Array.isArray(existingThread.turns)) return null;
  const turns = existingThread.turns;
  if (retry) {
    const isRetryableStatus = (st) => st === 'failed' || st === 'stopped' || st === 'streaming';
    let retryIdx = -1;
    if (retryTurnId) {
      retryIdx = turns.findIndex((t) => t.id === retryTurnId && t.by !== 'you');
    } else {
      for (let i = turns.length - 1; i >= 0; i--) {
        if (turns[i].by !== 'you' && isRetryableStatus(turns[i].status)) {
          retryIdx = i;
          break;
        }
      }
    }
    if (retryIdx > 0) {
      for (let i = retryIdx - 1; i >= 0; i--) {
        if (turns[i]?.by === 'you' && turns[i].text) {
          return turns[i];
        }
      }
    }
  }
  const lastHumanTurn = [...turns].reverse().find((t) => t.by === 'you');
  if (retry && lastHumanTurn) return lastHumanTurn;
  if (replyToTurn) return null;
  return lastHumanTurn || null;
}

/**
 * Compare the latest two independent agent answers to the same question in a conversation
 * and persist { text, by } or null on thread.crux.
 */
export async function computeCrux(archiveDir, threadId, { agent = null, runner = null, signal = null } = {}) {
  const resolvedArchiveDir = path.resolve(archiveDir);
  const thread = await getConversation(resolvedArchiveDir, threadId);
  if (!thread) throw httpError(404, `Conversation "${threadId}" not found.`);
  if (Array.isArray(thread.two)) throw httpError(409, severalAnswer(thread));

  const turns = Array.isArray(thread.turns) ? thread.turns : [];
  let lastHumanIdx = -1;
  for (let i = turns.length - 1; i >= 0; i--) {
    if (turns[i]?.by === 'you') {
      lastHumanIdx = i;
      break;
    }
  }
  const question = lastHumanIdx >= 0 ? turns[lastHumanIdx].text : (thread.prompt || '');
  const answers = turns
    .slice(lastHumanIdx + 1)
    .filter((t) => t && t.by !== 'you' && t.status === 'done' && t.text);

  // Deduplicate by distinct agents, taking the latest answer per agent.
  const byAgent = [];
  const seen = new Set();
  for (let i = answers.length - 1; i >= 0; i--) {
    if (!seen.has(answers[i].by)) {
      seen.add(answers[i].by);
      byAgent.unshift(answers[i]);
    }
  }
  if (byAgent.length < 2) {
    return { crux: null, thread };
  }

  const first = byAgent[byAgent.length - 2];
  const second = byAgent[byAgent.length - 1];
  const judgeAgent = normalizeAgentId(agent) || second.by;

  // Enforce unisolated agent gating and privacy exclusions before sending anything.
  await assertAgentAllowedOnArchive(resolvedArchiveDir, judgeAgent);

  const preview = await previewOutbound(resolvedArchiveDir, {
    agent: judgeAgent,
    prompt: question,
    place: thread.place || 'reader',
    anchor: thread.anchor || null,
    keptAnchor: thread.createdAt || 'before',
  });
  if (!preview.allowed) {
    throw httpError(403, preview.blockedReason || 'This item is marked never to be sent to agents.');
  }

  const turnsToScan = lastHumanIdx >= 0
    ? turns
    : (question ? [{ id: 'question', by: 'you', text: question }, ...turns] : turns);
  const cruxPrivacy = await filterPriorTurnsForPrivacy(resolvedArchiveDir, thread, turnsToScan);
  const cruxTargetIds = new Set([
    lastHumanIdx >= 0 ? turns[lastHumanIdx]?.id : (question ? 'question' : null),
    first.id,
    second.id,
  ].filter(Boolean));
  if ([...cruxTargetIds].some((id) => cruxPrivacy.excludedIds.has(id))) {
    throw httpError(
      403,
      'Cannot compare answers because an earlier turn draws on material marked never to be sent to agents.'
    );
  }

  const rules = await projectRules(resolvedArchiveDir, judgeAgent, thread.anchor, question + first.text + second.text, question, turns[lastHumanIdx]?.skills || []);
  const cruxTurns = [
    ...(lastHumanIdx >= 0 && turns[lastHumanIdx] ? [turns[lastHumanIdx]] : []),
    first,
    second,
  ];
  const cruxFlat = collectFlatSources(resolvedArchiveDir, {
    items: rules.items,
    anchor: thread.anchor,
    priorTurns: cruxTurns,
    priorSourcesByTurnId: cruxPrivacy.sourcesByTurnId,
  });
  const sent = await recordOutbound(resolvedArchiveDir, {
    agent: judgeAgent,
    purpose: 'conversation:crux',
    threadId: thread.id,
    place: thread.place || 'reader',
    items: [
      ...rules.items,
      ...(question ? [{ ref: `${thread.id}:question`, kind: 'conversation-question', title: 'Reader question', text: question }] : []),
      { ref: `${thread.id}:${first.id}`, kind: 'conversation-turn', title: `${first.by} (${first.id})`, text: first.text },
      { ref: `${thread.id}:${second.id}`, kind: 'conversation-turn', title: `${second.by} (${second.id})`, text: second.text },
    ],
    excluded: preview.excluded,
    sources: cruxFlat.sources,
    ...(cruxFlat.unknownSince ? { unknownSince: cruxFlat.unknownSince } : {}),
    promptChars: question.length,
  });

  const cruxPrompt = buildCruxPrompt({
    question,
    firstAgent: first.by,
    firstAnswer: first.text,
    secondAgent: second.by,
    secondAnswer: second.text,
  });

  const raw = await streamAgentReply({
    agent: judgeAgent,
    prompt: cruxPrompt, rules,
    archiveDir: resolvedArchiveDir,
    outboundId: sent.id,
    signal,
    useMcp: false,
    timeoutMs: 30_000,
    runner,
    typed: question,
  });

  const cruxText = parseCruxResponse(raw);
  const cruxObj = cruxText ? { text: cruxText, by: judgeAgent } : null;

  const updated = await withArchiveLock(resolvedArchiveDir, 'summons', async () => {
    const latest = await getConversation(resolvedArchiveDir, threadId);
    if (!latest) return null;
    latest.crux = cruxObj;
    latest.updatedAt = new Date().toISOString();
    await saveThreadRecord(resolvedArchiveDir, latest);
    return latest;
  });

  if (!updated) {
    throw httpError(404, `Conversation "${threadId}" was deleted.`);
  }

  return { crux: cruxObj, thread: updated };
}

/** What an agent has of its own memory with a question: what bears on it, and what the last two questions and answers were about. */
function memoryForQuestion(archiveDir, agent, { prompt, anchor, ctx, thread }) {
  const lately = (thread?.turns || []).slice(-4);
  return selectRelevantMemory(archiveDir, agent, {
    prompt,
    anchorRef: anchor?.ref || null,
    anchorWorkId: ctx.workId || anchor?.workId || null,
    targetRefs: anchor?.refs || [],
    lately: lately.map((t) => t.text || '').join('\n'),
    changed: lately.filter((t) => t.by === agent).flatMap((t) => (t.memoryUpdates || []).map((m) => m?.id)),
  });
}

function anchorForOutboundPreview(safeAnchor, resolvedAnchor, knowsCtx) {
  if (!safeAnchor) return null;
  if (
    knowsCtx?.isDay &&
    !knowsCtx.anyDayWhollyClosed &&
    knowsCtx.openEntryCount > 0 &&
    !knowsCtx.broadExcluded &&
    knowsCtx.excludedAnchorRefs?.length > 0 &&
    !safeAnchor.quote
  ) {
    return null;
  }
  if (knowsCtx?.isMorning) {
    return {
      ...safeAnchor,
      refs: knowsCtx.allowedRefs.length > 0 ? knowsCtx.allowedRefs : knowsCtx.excludedRefs,
      title: 'Morning page',
    };
  }
  return {
    ...safeAnchor,
    ref: resolvedAnchor.ref || knowsCtx.anchorRef || undefined,
    workId: knowsCtx.isNote ? undefined : (knowsCtx.workId || resolvedAnchor.workId || undefined),
    title: knowsCtx.title || resolvedAnchor.ref || undefined,
  };
}

/**
 * Preview exactly what passages and memory entries would leave the machine before
 * invoking any agent CLI.
 */
export async function previewConversationOutbound(
  archiveDir,
  { agent = 'claude', prompt = '', anchor = null, threadId = null, place = 'reader', replyToTurnId = null, includeQuestion = false, retry = false, retryTurnId = null, explain = null, quick = false, mode: rawMode = null, horizonHint = null, blind = false } = {}
) {
  const canonicalAgent = normalizeAgentId(agent) || 'claude';
  const existing = threadId ? await getConversation(archiveDir, threadId) : null;
  const resolvedAnchor = threadAnchor(anchor, existing);
  const explainSpec = normalizeExplainInput(explain, existing, prompt);
  const isQuick = !asksForAction(prompt) && (Boolean(quick) || String(rawMode || '').trim().toLowerCase() === 'quick') && !explainSpec;
  const mode = explainSpec ? 'explain' : (isQuick ? 'quick' : (existing ? 'reply' : 'ask'));

  let effectivePrompt = typeof prompt === 'string' ? prompt : '';
  if (explainSpec && !effectivePrompt.trim()) effectivePrompt = defaultExplainPrompt(explainSpec);

  const safeAnchor = resolvedAnchor ? await pointedAtNow(archiveDir, resolvedAnchor) : null;

  const knowsCtx = await gatherContext(archiveDir, {
    mode,
    place: explainSpec ? 'reader' : place,
    anchor: safeAnchor,
    prompt: effectivePrompt,
    explain: explainSpec,
    thread: existing,
    horizonHint,
    blind,
    filterPriorTurns: filterPriorTurnsForPrivacy,
  });

  const rawMemory = mode === 'quick'
    ? []
    : await memoryForQuestion(archiveDir, canonicalAgent, {
        prompt: knowsCtx.isBook
          ? [effectivePrompt, knowsCtx.searchTerms?.query].filter(Boolean).join(' ')
          : effectivePrompt,
        anchor: safeAnchor,
        ctx: { workId: knowsCtx.isNote ? null : knowsCtx.workId },
        thread: existing,
      });
  const memoryEntries = knowsCtx.isBook && mode !== 'quick'
    ? filterMemoryForHorizon(rawMemory, { ...knowsCtx, thisBookOnly: Boolean(explainSpec) })
    : rawMemory;

  const anchorForPreview = anchorForOutboundPreview(safeAnchor, resolvedAnchor, knowsCtx);

  const ruleItems = explainSpec || isQuick
    ? []
    : (await projectRules(archiveDir, canonicalAgent, anchorForPreview, effectivePrompt, effectivePrompt)).items;

  const preview = await previewOutbound(archiveDir, {
    agent: canonicalAgent,
    prompt: effectivePrompt,
    place: explainSpec ? 'reader' : place,
    anchor: anchorForPreview,
    keptAnchor: existing ? existing.createdAt || 'before' : null,
    contextItems: [...knowsCtx.contextItems, ...ruleItems],
    memoryEntries,
  });
  if (knowsCtx.excludedItems?.length > 0) {
    preview.excluded = [...(preview.excluded || []), ...knowsCtx.excludedItems];
  }
  if (existing && Array.isArray(existing.turns) && existing.turns.length > 0) {
    const priorPrivacy = await filterPriorTurnsForPrivacy(archiveDir, existing, existing.turns);
    if (priorPrivacy.excluded.length > 0) {
      preview.excluded = [...(preview.excluded || []), ...priorPrivacy.excluded];
    }
    if (replyToTurnId && priorPrivacy.excludedIds.has(replyToTurnId)) {
      preview.allowed = false;
      const ex = priorPrivacy.excluded.find((e) => e.ref === `${existing.id}:${replyToTurnId}`);
      if (ex?.leftOut && !preview.leftOut) preview.leftOut = ex.leftOut;
      if (!preview.blockedReason) {
        preview.blockedReason = ex?.leftOut
          ? `${ex.leftOut.label || 'This'} is left out for this book.`
          : 'That earlier reply draws on material marked never to be sent to agents.';
      }
    }
    const cleanPrompt = typeof prompt === 'string' ? prompt.trim() : '';
    if (!cleanPrompt) {
      const replyTurn = replyToTurnId ? existing.turns.find((t) => t.id === replyToTurnId) || null : null;
      // Work on this brings both halves of the exchange, even when several agents answered.
      const reusedTurn = includeQuestion
        ? replyTurn && existing.turns.slice(0, existing.turns.indexOf(replyTurn)).findLast(t => t.by === 'you')
        : findReusedPromptTurn(existing, { retry, retryTurnId, replyToTurn: replyTurn });
      if (includeQuestion && !reusedTurn || reusedTurn && priorPrivacy.excludedIds.has(reusedTurn.id)) {
        preview.allowed = false;
        const ex = reusedTurn ? priorPrivacy.excluded.find((e) => e.ref === `${existing.id}:${reusedTurn.id}`) : null;
        if (ex?.leftOut && !preview.leftOut) preview.leftOut = ex.leftOut;
        if (!preview.blockedReason) {
          preview.blockedReason = ex?.leftOut
            ? `${ex.leftOut.label || 'This'} is left out for this book.`
            : 'That earlier question draws on material marked never to be sent to agents.';
        }
      }
    }
  }
  if (preview.allowed && knowsCtx.anchorOnlyLeftOut && knowsCtx.anchorLeftOutItem) {
    preview.allowed = false;
    preview.blockedReason = `${knowsCtx.anchorLeftOutItem.label} is left out for this book.`;
    preview.leftOut = knowsCtx.anchorLeftOutItem;
  }
  return preview;
}

const plainWords = (text) => String(text || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** What an agent may be told to forget: what it keeps itself, and what any of them keeps about you. */
const canForget = async (archiveDir, agent) => (await listAgentMemory(archiveDir)).filter((e) => e.agent === agent || e.about === 'you');

/** The entry an agent withdraws: by its id, or by its very words when it had no id for them. */
async function entryToWithdraw(archiveDir, agent, { id, claim }) {
  const own = await canForget(archiveDir, agent);
  const known = own.find((e) => e.id === id);
  if (known) return known;
  const words = plainWords(claim);
  const said = words ? own.filter((e) => e.status !== 'withdrawn' && plainWords(e.claim) === words) : [];
  return said.length === 1 ? said[0] : null;
}

/** What the archive tools sent an agent while it answered, the first first, or null when that is not known. */
async function sentByTools(archiveDir, agent, outboundId) {
  const records = await listOutbound(archiveDir, { agent, limit: 1000 }), from = records.findIndex((r) => r.id === outboundId);
  return from < 0 ? null : records.slice(0, from).reverse().filter((r) => r.source === 'in-app-mcp');
}

const OF_A_BOOK = new Set(['book', 'text', 'block', 'footnote', 'passage']);
/** What it read with them, as `givenIn` has it, or null when that is not known. */
async function readWithTools(archiveDir, agent, outboundId) {
  const sent = await sentByTools(archiveDir, agent, outboundId), read = [];
  const entries = sent?.some((r) => /_own_memory$/.test(r.tool)) ? new Map((await listAgentMemory(archiveDir)).map((e) => [e.id, e])) : null;
  for (const x of (sent || []).flatMap((r) => r.items || [])) {
    if (x.kind === 'agent-memory' && !entries?.has(x.ref)) return null;
    read.push({ ...givenAs([x.ref, x.title, x.text, entries?.get(x.ref)]), work: OF_A_BOOK.has(x.kind) ? x.workId : null });
  }
  return sent && read;
}

/** What the agent changed in its memory with the archive tools while it answered: the record of what it was sent has it. */
async function memoryChangedByTools(archiveDir, agent, outboundId) {
  const during = (await sentByTools(archiveDir, agent, outboundId) || []).filter((r) => (r.tool === 'add_own_memory' || r.tool === 'revise_own_memory') && r.items?.[0]?.ref);
  if (during.length === 0) return [];
  const own = new Map((await canForget(archiveDir, agent)).map((e) => [e.id, e]));
  const changes = new Map();
  for (const [r, { ref }] of during.flatMap((r) => r.items.map((item) => [r, item]))) {
    const entry = own.get(ref);
    if (!entry) continue;
    const action = r.tool === 'add_own_memory' ? 'add' : entry.status === 'withdrawn' ? 'withdraw' : 'revise';
    changes.set(`${action} ${entry.id}`, { action, entry });
  }
  return [...changes.values()];
}

/**
 * The conversation as the page shows it: under an answer stands what it kept of you, `kept: [{ id, words }]`, and what it
 * forgot, `forgot: [id]`, as long as that is so. Read from the memory each time: the file of the conversation has only ids.
 */
export async function withMemory(archiveDir, thread) {
  if (!thread) return thread;
  let out = thread;
  if (thread.turns?.some((t) => t.memoryUpdates?.length)) {
    const all = new Map((await listAgentMemory(archiveDir)).map((e) => [e.id, e]));
    out = { ...out, turns: thread.turns.map((t) => {
      const of = (action) => (t.memoryUpdates || []).filter((m) => m.action === action).map((m) => all.get(m.id)).filter(Boolean);
      const kept = of('add').filter((e) => e.status !== 'withdrawn' && e.about === 'you').map((e) => ({ id: e.id, words: e.claim }));
      const forgot = of('withdraw').filter((e) => e.status === 'withdrawn').map((e) => e.id);
      return { ...t, ...(kept.length ? { kept } : {}), ...(forgot.length ? { forgot } : {}) };
    }) };
  }
  if (out.keptNote?.path) {
    const note = await getNote(archiveDir, out.keptNote.path).catch(() => null);
    if (!note || !noteBelongsToConversation(note.content, out)) out = { ...out, keptNote: null };
  }
  return out;
}

/** Your words that may stand behind what is kept of you: the question that is answered, and yours before it. Not when they are private by now. */
async function yourWords(archiveDir, thread, agentTurn) {
  const until = thread.turns.slice(0, thread.turns.findIndex((t) => t.id === agentTurn.id));
  const { allowed } = await filterPriorTurnsForPrivacy(archiveDir, thread, until);
  const said = [];
  for (const t of until.filter((x) => x.by === 'you').slice(-2).reverse()) {
    if (!allowed.includes(t)) break;
    said.push({ ref: `${thread.id}:${t.id}`, text: t.text || '', at: t.at });
  }
  return said;
}

/** Keeps what you said about yourself: `{ entry }`, `{ no: why }`, or nothing when it stands there already and goes along. */
async function keepAboutYou(archiveDir, agent, act, { said, where, exclusions, archiveMap }) {
  const { entry: asked, no } = keptAboutYou(act, { said, where }), entry = asked || await saidOfTheDraft(archiveDir, act, { exclusions, archiveMap, said, where });
  if (!entry) return { no };
  if (isMemoryEntryExcluded(exclusions, entry, archiveMap)) return { no: 'It was said about something that is private.' };
  const same = (e) => e.about === 'you' && sameWords(e.claim, entry.claim);
  const there = (await listAboutYou(archiveDir)).goes.find((e) => same(e) && !isMemoryEntryExcluded(exclusions, e, archiveMap));
  if (there) {
    await saidAgain(archiveDir, there.id, entry.at);
    return {};
  }
  // Said again it is kept again, but not learnt a second time from the same question.
  const taken = (await listAgentMemory(archiveDir)).some((e) => same(e) && e.status !== 'held' && e.evidence.some((ev) => ev.ref === entry.evidence[0].ref));
  return taken ? { no: 'The reader took this back.' } : { entry: await addMemoryEntry(archiveDir, agent, entry) };
}

async function applyAgentMemoryActions(archiveDir, agent, memoryActions, exclusions, archiveMap, { said = [], where = [], told = [] } = {}) {
  const applied = [];
  const refused = [];
  if (!Array.isArray(memoryActions) || memoryActions.length === 0) {
    return { applied, refused };
  }

  // Few notes at once, but all that you want forgotten.
  let changes = 0;
  let ofYou = 0;
  for (const act of memoryActions.slice(0, 100)) {
    if (!act || typeof act !== 'object') continue;
    const action = typeof act.action === 'string' ? act.action.trim().toLowerCase() : 'add';
    const withdraws = action === 'withdraw' || action === 'retract';
    const ofTheReader = /^(?:you|person|reader)$/i.test(String(act.about ?? '').trim());
    if (!withdraws && (ofTheReader ? (ofYou += 1) > 12 : (changes += 1) > 5)) {
      refused.push({ action, reason: 'Too many notes at once.' });
      continue;
    }

    // Refuse saving memory whose evidence cites an excluded book/memory.
    const evList = Array.isArray(act.evidence) ? act.evidence : [];
    const citesExcluded = evList.some((ev) => {
      const evRef = resolveAnchorRef(ev);
      return Boolean(evRef && matchExclusion(exclusions, evRef, { workId: ev?.workId, textId: ev?.textId }, archiveMap));
    });
    if (citesExcluded) {
      refused.push({ action, reason: 'Memory entry cites an item marked never to be sent.' });
      continue;
    }

    try {
      if (action === 'add' && ofTheReader) {
        const kept = await keepAboutYou(archiveDir, agent, act, { said, where, exclusions, archiveMap });
        if (kept.no) refused.push({ action, reason: kept.no });
        if (kept.entry) applied.push({ action: 'add', entry: kept.entry });
      } else if (action === 'revise' && ofTheReader) {
        refused.push({ action, reason: 'What is about the reader is not revised. When they say something else, it is a new entry.' });
      } else if (action === 'add' || (action === 'revise' && act.id)) {
        const before = action === 'add' ? null : await getMemoryEntry(archiveDir, act.id);
        const note = await noteForTheWork(archiveDir, act, { exclusions, archiveMap, before, told });
        // What they said themselves is theirs, whatever the agent says it is about.
        const kept = note.no && action === 'add' ? await keepAboutYou(archiveDir, agent, act, { said, where, exclusions, archiveMap }) : null;
        if (kept?.entry) applied.push({ action, entry: kept.entry });
        if (kept && !kept.no) continue;
        if (note.no) refused.push({ action, reason: note.no });
        else applied.push({ action, entry: await (action === 'add' ? addMemoryEntry(archiveDir, agent, note.entry, { stands: true }) : reviseMemoryEntry(archiveDir, agent, act.id, note.entry, { byAgent: true, stands: true })) });
      } else if (withdraws && (act.id || act.claim)) {
        const meant = await entryToWithdraw(archiveDir, agent, act);
        if (meant?.status === 'withdrawn') continue; // it was done with a tool, or before
        const entry = await retractMemoryEntry(archiveDir, agent, meant?.id || act.id);
        applied.push({ action: 'withdraw', entry });
        for (const { id } of await sameAboutYou(archiveDir, entry)) applied.push({ action: 'withdraw', entry: await retractMemoryEntry(archiveDir, agent, id) });
      } else {
        refused.push({ action, reason: 'Unknown or incomplete memory action.' });
      }
    } catch (err) {
      refused.push({ action, id: act.id || null, reason: err?.message || String(err) });
    }
  }
  return { applied, refused };
}

async function saveUnifiedArrangement(archiveDir, { agent, place, graph, scope, request, raw, say, valid, refused, ms }) {
  return withArchiveLock(archiveDir, 'arrangements', async () => {
    const arrDir = safeResolve(archiveDir, 'arrangements');
    await ensureDir(arrDir);
    const files = await fs.readdir(arrDir).catch(() => []);
    let maxNum = 0;
    for (const f of files) {
      const m = /^arr-(\d+)\.json$/.exec(f);
      if (m) {
        const n = Number(m[1]);
        if (n > maxNum) maxNum = n;
      }
    }
    const id = `arr-${String(maxNum + 1).padStart(2, '0')}`;
    const record = {
      id,
      date: todayIso(),
      at: new Date().toISOString(),
      agent,
      place,
      graph: graph || null,
      scope,
      request,
      raw,
      attempts: 1,
      say,
      do: valid,
      refused,
      ms,
    };
    await atomicWriteJson(safeResolve(arrDir, `${id}.json`), record);
    return record;
  });
}

/**
 * Run one conversation turn: new thread, follow-up, second-agent invite, or retry.
 * Streams prose deltas immediately via `onDelta`, decides answer vs. rearrange vs. both,
 * enforces privacy exclusions, records outbound disclosure, updates own memory when emitted,
 * and persists the thread atomically as a plain JSON file under <archive>/summons/.
 */
/** Its turns have claims and a word on each of them: only two.mjs writes them. */
const severalAnswer = (thread) => (thread.two.length > 2 ? 'Three agents answer in this conversation. Reply to all of them.' : 'Two agents answer in this conversation. Reply to both.');

function finishReadOnly(parsed) {
  if (parsed.memory.length || parsed.do.length) {
    parsed.prose = [parsed.prose, 'Nothing was changed. Use Ask to make changes.'].filter(Boolean).join('\n\n');
  }
  return parsed;
}

export async function runConversationTurn(
  archiveDir,
  {
    threadId = null,
    agent: rawAgent,
    prompt: rawPrompt = '',
    anchor: rawAnchor = null,
    place = 'reader',
    graph = null,
    state = null,
    replyToTurnId = null,
    blind = false,
    skipCrux = false,
    retry = false,
    retryTurnId = null,
    allowRearrange = true,
    useMcp = true,
    model = null,
    explain = null,
    quick = false,
    mode: rawMode = null,
    horizonHint = null,
    trigger = 'normal',
    escalatedKinds = [],
    ephemeral = false,
    signal: externalSignal = null,
    onDelta = null,
    onEvent = null,
    runner = null,
  } = {}
) {
  const agent = normalizeAgentId(rawAgent);
  if (!agent) {
    throw httpError(400, 'Invalid agent. Expected claude, codex, or antigravity.');
  }

  const resolvedArchiveDir = path.resolve(archiveDir);
  await assertAgentAllowedOnArchive(resolvedArchiveDir, agent);
  const cleanThreadId = typeof threadId === 'string' && threadId.trim() ? threadId.trim().toLowerCase() : null;

  // Reserve the active-run slot synchronously BEFORE any await so two simultaneous
  // follow-ups on the same thread cannot race and run side by side.
  const controller = new AbortController();
  let reservedThreadId = null;
  if (cleanThreadId) {
    if (activeRuns.has(runKey(resolvedArchiveDir, cleanThreadId))) {
      throw httpError(409, 'This conversation already has an answer in progress. Stop it first.');
    }
    reservedThreadId = cleanThreadId;
    activeRuns.set(runKey(resolvedArchiveDir, cleanThreadId), { runId: `${cleanThreadId}:pending:${Date.now()}`, controller, turnId: null, agent });
  }

  const onExternalAbort = () => controller.abort();
  externalSignal?.addEventListener('abort', onExternalAbort, { once: true });
  if (externalSignal?.aborted) controller.abort();
  try {
  await ensureDir(resolvedArchiveDir);

  let existingThread = null;
  if (cleanThreadId) {
    existingThread = await getConversation(resolvedArchiveDir, cleanThreadId);
    if (!existingThread) {
      throw httpError(404, `Conversation "${cleanThreadId}" not found.`);
    }
    if (Array.isArray(existingThread.two)) throw httpError(409, severalAnswer(existingThread));
  }

  // Determine the user prompt text (explicit, Explain default, or from retrying / inviting a second agent on the last reader question).
  const explainSpec = normalizeExplainInput(explain, existingThread, rawPrompt);
  const explicitQuick = (Boolean(quick) || String(rawMode || '').trim().toLowerCase() === 'quick') && !explainSpec;
  if (explainSpec || explicitQuick) {
    // Hard guard: Explain and Quick never enable archive MCP tools or page rearrangement.
    useMcp = false;
    allowRearrange = false;
  }

  let effectivePrompt = typeof rawPrompt === 'string' ? rawPrompt.trim() : '';
  let replyToTurn = null;
  let reusedPromptTurn = null;

  if (existingThread) {
    if (replyToTurnId) {
      replyToTurn = existingThread.turns.find((t) => t.id === replyToTurnId) || null;
      if (!replyToTurn) {
        throw httpError(404, `Turn "${replyToTurnId}" not found in conversation "${existingThread.id}".`);
      }
    }
    if (!effectivePrompt) {
      if (explainSpec && !retry) {
        effectivePrompt = defaultExplainPrompt(explainSpec);
      } else {
        reusedPromptTurn = findReusedPromptTurn(existingThread, { retry, retryTurnId, replyToTurn });
        if (reusedPromptTurn) {
          effectivePrompt = reusedPromptTurn.text;
        } else if (replyToTurn) {
          effectivePrompt = `Respond to ${replyToTurn.by}'s turn above on this question.`;
        }
      }
    }
  } else if (!effectivePrompt && explainSpec) {
    effectivePrompt = defaultExplainPrompt(explainSpec);
  }

  if (!effectivePrompt) {
    throw httpError(400, 'Prompt must be a non-empty string.');
  }

  const resolvedAnchor = threadAnchor(rawAnchor, existingThread);
  const resolvedPlace = explainSpec
    ? 'reader'
    : (typeof place === 'string' && place.trim()
        ? place.trim()
        : (existingThread?.place || existingThread?.surface || 'reader'));
  const resolvedGraph = explainSpec ? null : (typeof graph === 'string' && graph.trim() ? graph.trim().toLowerCase() : null);

  // Resolve plain-rules routing when "Alexandria chooses" ('auto') or explicit quick/stronger trigger is used.
  const brief = explainSpec?.depth === 'brief' && model === 'auto';
  const shouldRoute = brief || !explainSpec && (model === 'auto' || explicitQuick || trigger === 'quick' || trigger === 'stronger');
  let route = null;
  if (shouldRoute) {
    const probed = await probeSingleAgent(agent, false).catch(() => null);
    route = routeQuestion({
      trigger: brief || explicitQuick && trigger === 'normal' ? 'quick' : trigger,
      prompt: brief ? '' : effectivePrompt,
      quote: resolvedAnchor?.quote || '',
      place: resolvedPlace,
      escalatedKinds,
      agent,
      availableModels: probed?.models || [],
    });
  }
  const effectiveModel = model === 'auto'
    ? (route?.model || null)
    : (trigger === 'stronger' && route?.model ? route.model : (model && model !== 'auto' ? model : null));
  const isQuick = !explainSpec && Boolean(route?.quickContext && (explicitQuick || model === 'auto'));
  const useQuickContext = isQuick;
  const knowsMode = explainSpec ? 'explain' : (isQuick ? 'quick' : (existingThread ? 'reply' : 'ask'));
  const effectiveEffort = (isQuick || (model === 'auto' && route?.effort === 'low')) ? 'low' : null;
  const effectiveUseMcp = (explainSpec || isQuick) ? false : useMcp;
  const safeAnchor = resolvedAnchor ? await pointedAtNow(resolvedArchiveDir, resolvedAnchor) : null;

  // Single unified context gatherer (`knows.mjs`) for Explain, Ask, Reply, and Quick.
  const knowsCtx = await gatherContext(resolvedArchiveDir, {
    mode: knowsMode,
    place: resolvedPlace,
    anchor: safeAnchor,
    prompt: effectivePrompt,
    explain: explainSpec,
    thread: existingThread,
    horizonHint,
    blind,
    filterPriorTurns: filterPriorTurnsForPrivacy,
  });
  const ctx = { workId: knowsCtx.workId, title: knowsCtx.title, blocks: knowsCtx.contextItems };
  const rawMemory = isQuick
    ? []
    : await memoryForQuestion(resolvedArchiveDir, agent, {
        prompt: knowsCtx.isBook
          ? [effectivePrompt, knowsCtx.searchTerms?.query].filter(Boolean).join(' ')
          : effectivePrompt,
        anchor: safeAnchor,
        ctx: { workId: knowsCtx.isNote ? null : knowsCtx.workId },
        thread: existingThread,
      });
  const relevantMemory = knowsCtx.isBook && !isQuick
    ? filterMemoryForHorizon(rawMemory, { ...knowsCtx, thisBookOnly: Boolean(explainSpec) })
    : rawMemory;
  const anchorForPreview = anchorForOutboundPreview(safeAnchor, resolvedAnchor, knowsCtx);
  const anchorForPrompt = anchorForPreview && knowsCtx.anchorLeftOut
    ? { ...anchorForPreview, quote: '' }
    : anchorForPreview;

  const preview = await previewOutbound(resolvedArchiveDir, {
    agent,
    prompt: effectivePrompt,
    place: resolvedPlace,
    anchor: anchorForPreview,
    keptAnchor: existingThread ? existingThread.createdAt || 'before' : null,
    contextItems: ctx.blocks,
    memoryEntries: relevantMemory,
  });

  if (!preview.allowed) {
    throw httpError(403, preview.blockedReason || 'This item is marked never to be sent to agents.');
  }
  if (knowsCtx.anchorOnlyLeftOut && knowsCtx.anchorLeftOutItem) {
    throw Object.assign(
      httpError(409, `${knowsCtx.anchorLeftOutItem.label} is left out for this book.`),
      { code: 'left_out', leftOut: knowsCtx.anchorLeftOutItem }
    );
  }

  // Filter context blocks & memory strictly to the allowed set from previewOutbound.
  const allowedRefs = new Set(preview.willSend.map((x) => x.ref).filter(Boolean));
  const safeContextBlocks = ctx.blocks.filter((b) => allowedRefs.has(b.ref));
  const safeMemory = relevantMemory.filter((m) => allowedRefs.has(m.id));
  const safeKnowsCtx = knowsCtx.isBook
    ? {
        ...knowsCtx,
        beforeBlocks: knowsCtx.beforeBlocks.filter((b) => allowedRefs.has(b.ref)),
        passageBlocks: knowsCtx.passageBlocks.filter((b) => allowedRefs.has(b.ref)),
        afterBlocks: (knowsCtx.afterBlocks || []).filter((b) => allowedRefs.has(b.ref)),
        earlierThreads: knowsCtx.earlierThreads.filter((pt) => allowedRefs.has(pt.ref)),
        otherQuestions: knowsCtx.otherQuestions.filter((q) => allowedRefs.has(q.ref)),
        bookNotes: knowsCtx.bookNotes.filter((n) => allowedRefs.has(n.ref)),
        earlierHits: knowsCtx.earlierHits.filter((h) => allowedRefs.has(h.ref)),
        storySoFar: preview.willSend.some((x) => x.kind === 'story-so-far') ? knowsCtx.storySoFar : '',
      }
    : knowsCtx.isManuscript
      ? {
          ...knowsCtx,
          blocks: knowsCtx.blocks.filter((b) => allowedRefs.has(b.ref)),
          earlierThreads: knowsCtx.earlierThreads.filter((pt) => allowedRefs.has(pt.ref)),
          otherQuestions: knowsCtx.otherQuestions.filter((q) => allowedRefs.has(q.ref)),
          after: knowsCtx.after && allowedRefs.has(knowsCtx.after.ref) ? knowsCtx.after : null,
          chapterPlan: knowsCtx.chapterPlan && allowedRefs.has(knowsCtx.chapterPlan.ref) ? knowsCtx.chapterPlan : null,
          mentionedChapters: (knowsCtx.mentionedChapters || []).filter((ch) => allowedRefs.has(ch.ref)),
          namedNotes: knowsCtx.namedNotes.filter((n) => allowedRefs.has(n.ref)),
          rejectedChanges: (knowsCtx.rejectedChanges || []).filter((r) => allowedRefs.has(r.ref)),
        }
      : knowsCtx.isNote
        ? {
            ...knowsCtx,
            blocks: knowsCtx.blocks.filter((b) => allowedRefs.has(b.ref)),
            earlierThreads: knowsCtx.earlierThreads.filter((pt) => allowedRefs.has(pt.ref)),
            otherQuestions: knowsCtx.otherQuestions.filter((q) => allowedRefs.has(q.ref)),
            mentionedChapters: (knowsCtx.mentionedChapters || []).filter((ch) => allowedRefs.has(ch.ref)),
            namedNotes: (knowsCtx.namedNotes || []).filter((n) => allowedRefs.has(n.ref)),
          }
        : knowsCtx.isDay
          ? {
              ...knowsCtx,
              blocks: knowsCtx.blocks.filter((b) => allowedRefs.has(b.ref)),
              days: knowsCtx.days
                .map((d) => ({
                  ...d,
                  entries: d.entries.filter((x) => allowedRefs.has(x.ref)),
                  notes: d.notes.filter((x) => allowedRefs.has(x.ref)),
                  marks: d.marks.filter((x) => allowedRefs.has(x.ref)),
                  answers: d.answers.filter((x) => allowedRefs.has(x.ref)),
                }))
                .filter((d) => d.entries.length || d.notes.length || d.marks.length || d.answers.length),
            }
          : knowsCtx.isMorning
            ? {
                ...knowsCtx,
                blocks: knowsCtx.blocks.filter((b) => allowedRefs.has(b.ref)),
                morningItems: (knowsCtx.morningItems || []).filter((b) => allowedRefs.has(b.ref)),
              }
          : null;
  const safeKnowsReceipt = safeKnowsCtx?.isBook && safeKnowsCtx.knows
    ? buildKnowsReceipt({
        workId: safeKnowsCtx.workId,
        horizon: safeKnowsCtx.horizon,
        mode: safeKnowsCtx.mode,
        wholePage: Boolean(explainSpec?.wholePage || horizonHint?.wholePage),
        anchorChap: safeKnowsCtx.knows.items.find((it) => it.kind === 'chapter')
          ? { id: safeKnowsCtx.knows.items.find((it) => it.kind === 'chapter').ref, title: safeKnowsCtx.knows.items.find((it) => it.kind === 'chapter').label }
          : null,
        anchorStartPos: safeKnowsCtx.anchorRef ? { blockId: safeKnowsCtx.anchorRef } : null,
        anchorLeftOut: Boolean(safeKnowsCtx.anchorLeftOut),
        earlierThreads: safeKnowsCtx.earlierThreads,
        otherQuestions: safeKnowsCtx.otherQuestions,
        storySoFar: safeKnowsCtx.storySoFar,
        bookNotes: safeKnowsCtx.bookNotes,
        earlierHits: safeKnowsCtx.earlierHits,
        sizes: safeKnowsCtx.sizes,
      })
    : safeKnowsCtx?.knows
      ? {
          ...safeKnowsCtx.knows,
          items: safeKnowsCtx.knows.items.filter((it) => it.kind === 'chapter' || (it.kind === 'note' && it.part === 'a') || it.leftOut || allowedRefs.has(it.ref)),
        }
      : null;
  let turnKnowsReceipt = safeKnowsReceipt;
  const explainCtx = explainSpec ? knowsCtx : null;
  const about = isQuick ? null : await listAboutYou(resolvedArchiveDir); // it is told when this is not the whole list
  const keptBack = isQuick ? 0 : about.stays.length + about.goes.filter((e) => !safeMemory.some((m) => m.id === e.id)).length;

  // Sanitize state against privacy exclusions so excluded openText/lastOpen never leak.
  let safeState = useQuickContext ? null : saidByPage(state);
  let keptOfPage = [];
  if (!useQuickContext && state && typeof state === 'object') {
    const exclusionsForState = await exclusionsForAgents(resolvedArchiveDir);
    if (exclusionsForState.items.length > 0) {
      const exclMap = await loadArchiveExclusionMap(resolvedArchiveDir);
      const nextState = { ...state };
      delete nextState.pictures; // a painting can have its title from something that is private now
      if (nextState.openText?.id && matchExclusion(exclusionsForState, nextState.openText.id, { textId: nextState.openText.id, workId: nextState.openText.workId, kind: 'text' }, exclMap)) {
        delete nextState.openText;
      }
      if (nextState.lastOpen && typeof nextState.lastOpen === 'object') {
        const lo = { ...nextState.lastOpen };
        if (lo.book && (matchExclusion(exclusionsForState, lo.book.id, { workId: lo.book.workId || lo.book.id, textId: lo.book.textId }, exclMap) ||
            (lo.book.textId && matchExclusion(exclusionsForState, lo.book.textId, { textId: lo.book.textId, workId: lo.book.workId }, exclMap)))) {
          delete lo.book;
        }
        if (lo.manuscript && matchExclusion(exclusionsForState, lo.manuscript.id, { manuscriptId: lo.manuscript.id, kind: 'manuscript' }, exclMap)) {
          delete lo.manuscript;
        }
        if (Object.keys(lo).length > 0) nextState.lastOpen = lo;
        else delete nextState.lastOpen;
      }
      ({ state: safeState, excluded: keptOfPage } = await stateForAgents(resolvedArchiveDir, nextState));
    }
  }

  const priorForIntent = existingThread?.turns || [];
  const wantsFullRearrange = !explainSpec && !isQuick && allowRearrange && asksForRearrange(effectivePrompt, {
    place: resolvedPlace,
    priorTurns: priorForIntent,
  });
  const effectiveAllowRearrange = (explainSpec || isQuick) ? false : allowRearrange;
  const rearrangeDetail = wantsFullRearrange ? 'full' : 'short';

  // Build compact archive context if client advertises archive-ref rearranging verbs or needs lastOpen context on graph.
  // For plain literary Reader book questions on the compact verb list, defer archiveContext until an invalid-action retry needs it.
  let archiveContext = '';
  const archiveLines = [];
  const skipReaderArchiveOnShort = Boolean(
    resolvedPlace === 'reader' && safeKnowsCtx?.isBook && !wantsFullRearrange
  );
  const clientAdvertisesArchiveVerbs = effectiveAllowRearrange &&
    Array.isArray(safeState?.supportedVerbs) &&
    safeState.supportedVerbs.some((v) => ARCHIVE_REF_VERBS.has(v));
  const needsGraphLastOpenContext = effectiveAllowRearrange && resolvedPlace === 'graph' && Boolean(safeState?.lastOpen);
  if ((!skipReaderArchiveOnShort && clientAdvertisesArchiveVerbs) || needsGraphLastOpenContext) {
    archiveContext = await buildArchivePromptContext(resolvedArchiveDir, {
      place: resolvedPlace,
      state: safeState,
      given: archiveLines,
      knowsCtx: safeKnowsCtx,
    });
    if (clientAdvertisesArchiveVerbs && safeState.supportedVerbs.includes('draft.aim')) archiveContext = `${archiveContext}\nToday is ${dayOf(Date.now())}.`.trim();
  }

  if (existingThread && (replyToTurn || reusedPromptTurn)) {
    const existingPrivacy = await filterPriorTurnsForPrivacy(resolvedArchiveDir, existingThread, existingThread.turns);
    if (replyToTurn && existingPrivacy.excludedIds.has(replyToTurn.id)) {
      const ex = existingPrivacy.excluded.find((e) => e.ref === `${existingThread.id}:${replyToTurn.id}`);
      if (ex?.leftOut) {
        throw Object.assign(
          httpError(409, `${ex.leftOut.label || 'This'} is left out for this book.`),
          { code: 'left_out', leftOut: ex.leftOut }
        );
      }
      throw httpError(403, 'That earlier reply draws on material marked never to be sent to agents.');
    }
    if (reusedPromptTurn && existingPrivacy.excludedIds.has(reusedPromptTurn.id)) {
      const ex = existingPrivacy.excluded.find((e) => e.ref === `${existingThread.id}:${reusedPromptTurn.id}`);
      if (ex?.leftOut) {
        throw Object.assign(
          httpError(409, `${ex.leftOut.label || 'This'} is left out for this book.`),
          { code: 'left_out', leftOut: ex.leftOut }
        );
      }
      throw httpError(403, 'That earlier question draws on material marked never to be sent to agents.');
    }
  }

  // Ephemeral quick questions stream directly without writing to summons/ until the reader presses Keep.
  if (ephemeral && !existingThread) {
    const startedAt = Date.now();
    const quickTurnId = 'quick-1';
    const quickPrompt = useQuickContext
      ? buildQuickPrompt({
          agent,
          prompt: effectivePrompt,
          anchor: anchorForPrompt,
          contextBlocks: safeContextBlocks,
          knowsCtx: safeKnowsCtx,
          priorTurns: [],
        })
      : buildConversationPrompt({
          agent, prompt: effectivePrompt, place: resolvedPlace, graph: resolvedGraph, anchor: anchorForPrompt,
          contextBlocks: safeContextBlocks, knowsCtx: safeKnowsCtx, relevantMemory: safeMemory, keptBack, priorTurns: [],
          replyToTurn: null, askForCrux: false, allowRearrange: false, state: safeState, archiveContext: '', useMcp: false,
        });
    const quickHumanSources = collectAnchorSources(resolvedArchiveDir, anchorForPreview || resolvedAnchor);
    const quickFlat = collectFlatSources(resolvedArchiveDir, {
      items: preview.willSend,
      anchor: anchorForPreview || resolvedAnchor,
    });
    const quickPromptHash = sha256Hex(effectivePrompt);
    const quickAnchorRef = (anchorForPreview || resolvedAnchor)?.ref || null;
    const outboundRecord = await recordOutbound(resolvedArchiveDir, {
      agent,
      purpose: useQuickContext ? 'quick' : 'conversation',
      place: resolvedPlace,
      items: preview.willSend,
      excluded: [...(preview.excluded || []), ...(knowsCtx.excludedItems || []), ...keptOfPage],
      sources: quickFlat.sources,
      humanSources: quickHumanSources,
      ...(quickFlat.unknownSince ? { unknownSince: quickFlat.unknownSince } : {}),
      promptHash: quickPromptHash,
      anchorRef: quickAnchorRef,
      promptChars: effectivePrompt.length,
    });
    if (typeof onEvent === 'function') {
      onEvent('started', { threadId: null, turnId: quickTurnId, agent, outboundId: outboundRecord.id });
    }
    const readOnly = createActionStreamSplitter(chunk => onDelta?.(chunk));
    let reportedModel = null;
    await streamAgentReply({
      agent,
      prompt: quickPrompt,
      typed: effectivePrompt,
      archiveDir: resolvedArchiveDir,
      outboundId: outboundRecord.id,
      signal: controller.signal,
      onDelta: chunk => readOnly.push(chunk),
      onModel: (m) => { reportedModel = m; },
      useMcp: false,
      model: effectiveModel,
      effort: effectiveEffort,
      quick: useQuickContext,
      runner,
    });
    const text = finishReadOnly(readOnly.finish()).prose;
    rememberEphemeralQuick(resolvedArchiveDir, {
      outboundId: outboundRecord.id,
      agent,
      place: resolvedPlace,
      anchorRef: quickAnchorRef,
      promptHash: quickPromptHash,
      responseHash: sha256Hex(text.trim()),
      sources: quickFlat.sources,
      humanSources: quickHumanSources,
      ...(quickFlat.unknownSince ? { unknownSince: quickFlat.unknownSince } : {}),
      at: outboundRecord.at,
    });
    return {
      thread: null,
      turn: {
        id: quickTurnId,
        by: agent,
        text: text.trim(),
        at: new Date().toISOString(),
        status: 'done',
        outboundId: outboundRecord.id,
        sources: quickFlat.sources,
        ...(quickFlat.unknownSince ? { unknownSince: quickFlat.unknownSince } : {}),
        ...(reportedModel ? { model: reportedModel } : {}),
        ...(turnKnowsReceipt ? { knows: turnKnowsReceipt } : {}),
      },
      route: answeredRoute(route, agent, effectiveModel, reportedModel),
      ...(safeKnowsReceipt ? { knows: safeKnowsReceipt } : {}),
      outbound: outboundRecord,
      ms: Date.now() - startedAt,
    };
  }

  const named = explainSpec
    ? {}
    : (reusedPromptTurn ? { skills: reusedPromptTurn.skills || [] } : await namedSkills(resolvedArchiveDir, anchorForPreview, effectivePrompt));
  // Reserve/create thread + turns atomically before streaming starts.
  const nowIso = new Date().toISOString();
  let thread;
  let agentTurn;
  let priorTurnsForPrompt;
  let priorRetryText = '';
  let askForCrux = false;

  const openDayEntries = knowsCtx.isDay ? safeContextBlocks.filter((b) => b.kind === 'memory') : [];
  const effectiveAnchorForRecord = (
    knowsCtx.isDay &&
    !knowsCtx.anyDayWhollyClosed &&
    knowsCtx.openEntryCount > 0 &&
    knowsCtx.excludedAnchorRefs?.length > 0 &&
    safeContextBlocks.length > 0 &&
    !knowsCtx.broadExcluded &&
    !safeAnchor?.quote
  )
    ? (openDayEntries.length === 1
        ? { ref: openDayEntries[0].ref }
        : openDayEntries.length > 1
          ? { refs: openDayEntries.map((b) => b.ref) }
          : safeContextBlocks.length === 1
            ? { ref: safeContextBlocks[0].ref }
            : { refs: safeContextBlocks.map((b) => b.ref) })
    : (anchorForPreview || resolvedAnchor);
  const turnAnchor = compactTurnAnchor(effectiveAnchorForRecord);
  const humanTurnSources = collectAnchorSources(resolvedArchiveDir, effectiveAnchorForRecord || resolvedAnchor);

  await withArchiveLock(resolvedArchiveDir, 'summons', async () => {
    if (!existingThread) {
      const id = await nextThreadId(resolvedArchiveDir);
      const humanTurn = {
        id: 'turn-1',
        by: 'you',
        text: effectivePrompt,
        ...(turnAnchor ? { anchor: turnAnchor } : {}),
        sources: humanTurnSources,
        ...named,
        ...(explainSpec ? { depth: explainSpec.depth } : {}),
        at: nowIso,
        status: 'done',
      };
      agentTurn = {
        id: 'turn-2',
        by: agent,
        text: '',
        ...(explainSpec ? { depth: explainSpec.depth } : {}),
        at: nowIso,
        status: 'streaming',
      };
      thread = {
        id,
        ...(explainSpec ? {
          kind: 'explain',
          explain: {
            workId: explainCtx.workId,
            wholePage: explainSpec.wholePage,
            horizon: explainCtx.horizon,
            storyUpdated: false,
          },
        } : {}),
        date: todayIso(),
        createdAt: nowIso,
        updatedAt: nowIso,
        surface: normalizeSurface(resolvedPlace),
        place: resolvedPlace,
        agent,
        participants: [agent],
        anchor: effectiveAnchorForRecord || { ref: resolvedPlace, quote: '' },
        prompt: effectivePrompt,
        response: [],
        turns: [humanTurn, agentTurn],
        crux: null,
        followups: [],
        residue: { gloss: '', crossrefs: [], memory: [] },
      };
      priorTurnsForPrompt = [];
      reservedThreadId = id;
      activeRuns.set(runKey(resolvedArchiveDir, id), { runId: `${id}:${agentTurn.id}:${Date.now()}`, controller, turnId: agentTurn.id, agent });
      await saveThreadRecord(resolvedArchiveDir, thread);
      return;
    }

    // Re-read inside lock.
    thread = await getConversation(resolvedArchiveDir, existingThread.id);
    const turns = thread.turns.slice();

    if (retry) {
      let targetIdx = -1;
      const isRetryableStatus = (st) => st === 'failed' || st === 'stopped' || st === 'streaming';
      if (retryTurnId) {
        const idx = turns.findIndex((t) => t.id === retryTurnId && t.by !== 'you');
        if (idx === -1) {
          throw httpError(404, `Turn "${retryTurnId}" not found in conversation "${thread.id}".`);
        }
        if (!isRetryableStatus(turns[idx].status)) {
          throw httpError(409, `Turn "${retryTurnId}" already finished and cannot be overwritten by retry.`);
        }
        targetIdx = idx;
      } else {
        for (let i = turns.length - 1; i >= 0; i--) {
          if (turns[i].by !== 'you' && isRetryableStatus(turns[i].status)) {
            targetIdx = i;
            break;
          }
        }
      }
      if (targetIdx === -1) {
        throw httpError(400, 'No failed, stopped, or interrupted turn to retry.');
      }
      priorTurnsForPrompt = turns.slice(0, targetIdx);
      // Only preserve prior partial text when retrying with the same agent (never attribute A's words to B).
      priorRetryText = turns[targetIdx].by === agent && typeof turns[targetIdx].text === 'string'
        ? turns[targetIdx].text
        : '';
      agentTurn = {
        ...turns[targetIdx],
        by: agent,
        text: '',
        at: nowIso,
        status: 'streaming',
        error: undefined,
        errorCode: undefined,
      };
      delete agentTurn.error;
      delete agentTurn.errorCode;
      turns[targetIdx] = agentTurn;
    } else {
      // Determine whether this is a new reader turn OR inviting a second agent on the existing last question.
      const lastTurn = turns[turns.length - 1];
      const hasNewPromptText = (typeof rawPrompt === 'string' && rawPrompt.trim().length > 0) || Boolean(explainSpec);
      const isInvitingSecondAgent = !explainSpec && (!hasNewPromptText || Boolean(replyToTurn) || Boolean(blind));

      if (blind && !replyToTurn) {
        // Blind second-agent answer ("Ask Codex too"): hide other agents' answers to the current question.
        let lastHumanIdx = -1;
        for (let i = turns.length - 1; i >= 0; i--) {
          if (turns[i]?.by === 'you') {
            lastHumanIdx = i;
            break;
          }
        }
        priorTurnsForPrompt = lastHumanIdx >= 0 ? turns.slice(0, lastHumanIdx + 1) : [];
      } else {
        priorTurnsForPrompt = turns.slice();
      }
      if (hasNewPromptText) {
        const userTurn = {
          id: `turn-${turns.length + 1}`,
          by: 'you',
          text: effectivePrompt,
          ...(turnAnchor ? { anchor: turnAnchor } : {}),
          sources: humanTurnSources,
          ...named,
          ...(explainSpec ? { depth: explainSpec.depth } : {}),
          at: nowIso,
          status: 'done',
          ...(replyToTurn ? { replyTo: replyToTurn.id } : {}),
        };
        turns.push(userTurn);
      }

      // Check if another agent already answered since the last reader question (or earlier in thread).
      const otherAgentAnswered = turns.some((t) => t.by !== 'you' && t.by !== agent && t.status === 'done');
      if (otherAgentAnswered && !blind && (isInvitingSecondAgent || Boolean(replyToTurn))) {
        askForCrux = true;
      }

      agentTurn = {
        id: `turn-${turns.length + 1}`,
        by: agent,
        text: '',
        ...(explainSpec ? { depth: explainSpec.depth } : {}),
        at: nowIso,
        status: 'streaming',
        ...(replyToTurn ? { replyTo: replyToTurn.id } : {}),
        ...(blind ? { blind: true } : {}),
      };
      turns.push(agentTurn);
      void lastTurn;
    }

    if (explainSpec && explainCtx) {
      thread.kind = 'explain';
      thread.explain = {
        ...(thread.explain || {}),
        workId: explainCtx.workId,
        wholePage: explainSpec.wholePage,
        horizon: explainCtx.horizon,
      };
    }
    thread.turns = turns;
    thread.participants = [...new Set([...(thread.participants || []), agent])];
    thread.updatedAt = nowIso;
    activeRuns.set(runKey(resolvedArchiveDir, thread.id), { runId: `${thread.id}:${agentTurn.id}:${Date.now()}`, controller, turnId: agentTurn.id, agent });
    await saveThreadRecord(resolvedArchiveDir, thread);
  });

  let outboundRecord = null;
  let turnSources = null;
  let turnUnknownSince = null;
  const startedAt = Date.now();
  const splitter = createActionStreamSplitter((proseDelta) => {
    if (typeof onDelta === 'function') onDelta(proseDelta);
  });

  try {
    // Re-check earlier turns against current privacy exclusions and per-book leave-outs.
    // Turns of the very conversation being continued always go along (the person has read them);
    // the book horizon rule continues to hold for other conversations and for the book's text.
    const priorBeforePrivacy = priorTurnsForPrompt;
    const priorPrivacy = await filterPriorTurnsForPrivacy(resolvedArchiveDir, thread, priorBeforePrivacy);
    priorTurnsForPrompt = priorPrivacy.allowed;
    if (priorPrivacy.excluded.length > 0) {
      const droppedAnswers = priorBeforePrivacy.filter((t) => t && t.by !== 'you' && priorPrivacy.excludedIds.has(t.id)).length;
      const droppedCount = droppedAnswers || priorPrivacy.excluded.length;
      const droppedNoun = droppedAnswers > 0
        ? (droppedCount === 1 ? 'earlier answer' : 'earlier answers')
        : (droppedCount === 1 ? 'earlier turn' : 'earlier turns');
      const anyPrivate = priorPrivacy.excluded.some((e) => !e.leftOut);
      const droppedSummary = anyPrivate
        ? `${droppedCount} ${droppedNoun} stayed out (private)`
        : `${droppedCount} ${droppedNoun} left out`;
      const droppedItems = [];
      if (anyPrivate) {
        droppedItems.push({
          kind: 'question',
          part: 'b',
          ref: null,
          label: droppedSummary,
          href: null,
          leftOut: true,
        });
      }
      const seenLo = new Set();
      for (const ex of priorPrivacy.excluded) {
        if (!ex.leftOut?.ref || seenLo.has(ex.leftOut.ref)) continue;
        seenLo.add(ex.leftOut.ref);
        droppedItems.push({
          kind: ex.leftOut.kind || 'chapter',
          part: 'b',
          ref: ex.leftOut.ref,
          label: `${ex.leftOut.label || ex.leftOut.ref} (left out)`,
          href: null,
          leftOut: true,
        });
      }
      if (turnKnowsReceipt) {
        turnKnowsReceipt = {
          ...turnKnowsReceipt,
          summary: [turnKnowsReceipt.summary, droppedSummary].filter(Boolean).join(', '),
          items: [...(turnKnowsReceipt.items || []), ...droppedItems],
        };
      } else {
        turnKnowsReceipt = {
          workId: safeKnowsCtx?.workId || null,
          horizon: null,
          mode: knowsMode,
          summary: droppedSummary,
          sizes: safeKnowsCtx?.sizes || { a: 0, b: 0, c: 0, d: 0, e: 0, total: 0 },
          items: droppedItems,
        };
      }
    }

    // Record exact outbound transmission (including archive context and prior turns) before streaming starts.
    const ledgerItems = [...preview.willSend];
    if (archiveContext) {
      ledgerItems.push({
        ref: 'archive-context',
        kind: 'archive-context',
        title: 'Archive index & passage snippets',
        text: archiveContext,
      });
    }
    for (const pt of priorTurnsForPrompt || []) {
      if (pt && pt.text && pt.status !== 'failed') {
        ledgerItems.push({
          ref: `${thread.id}:${pt.id}`,
          kind: 'conversation-turn',
          title: `${pt.by === 'you' ? 'Reader' : pt.by} (${pt.id})`,
          text: pt.text,
        });
      }
    }
    // Stopped before anything went out: your question is kept, and no agent gets it.
    if (controller.signal.aborted) {
      throw Object.assign(new Error('Stopped before the reply finished.'), { errorCode: 'stopped', aborted: true });
    }
    const wantStory = Boolean(
      safeKnowsCtx?.isBook &&
      !isQuick &&
      (explainSpec ? (explainSpec.depth === 'brief' || !safeKnowsCtx.storyMatchesHorizon) : !safeKnowsCtx.storyMatchesHorizon)
    );
    const promptSafeState = effectiveAllowRearrange
      ? await sanitizeArrangeStateForLeftOut(resolvedArchiveDir, safeState)
      : safeState;
    const question = {
      agent, prompt: effectivePrompt, place: resolvedPlace, graph: resolvedGraph, anchor: anchorForPrompt,
      contextBlocks: safeContextBlocks, knowsCtx: safeKnowsCtx, relevantMemory: safeMemory, keptBack,
      priorTurns: useQuickContext ? priorTurnsForPrompt.slice(-2) : priorTurnsForPrompt,
      replyToTurn, askForCrux: useQuickContext ? false : askForCrux, allowRearrange: effectiveAllowRearrange,
      rearrangeDetail,
      state: promptSafeState, archiveContext, useMcp: effectiveUseMcp, wantStory,
    };
    const basePrompt = explainSpec
      ? buildExplainPrompt({
          agent,
          depth: explainSpec.depth,
          wholePage: explainSpec.wholePage,
          prompt: effectivePrompt,
          anchor: anchorForPrompt,
          knowsCtx: safeKnowsCtx,
          relevantMemory: safeMemory,
          priorTurns: priorTurnsForPrompt,
          wantStory,
        })
      : (useQuickContext ? buildQuickPrompt(question) : buildConversationPrompt(question));
    const rules = (explainSpec || (isQuick && !(named.skills || []).length))
      ? { items: [], text: '', grant: null }
      : await projectRules(resolvedArchiveDir, agent, anchorForPreview, basePrompt, effectivePrompt, named.skills);
    ledgerItems.push(...rules.items);
    const flat = collectFlatSources(resolvedArchiveDir, {
      items: ledgerItems,
      anchor: effectiveAnchorForRecord || anchorForPreview || resolvedAnchor,
      priorTurns: priorTurnsForPrompt,
      priorSourcesByTurnId: priorPrivacy.sourcesByTurnId,
      archiveContext,
    });
    turnSources = flat.sources;
    turnUnknownSince = flat.unknownSince || null;
    for (const pt of priorTurnsForPrompt || []) {
      const u = pt?.id ? priorPrivacy.unknownSinceByTurnId?.get(pt.id) : null;
      if (u && (!turnUnknownSince || u < turnUnknownSince)) turnUnknownSince = u;
    }
    outboundRecord = await recordOutbound(resolvedArchiveDir, {
      agent,
      purpose: explainSpec ? 'explain' : (useQuickContext ? 'quick' : 'conversation'),
      threadId: thread.id,
      place: resolvedPlace,
      items: ledgerItems,
      excluded: [...(preview.excluded || []), ...(knowsCtx.excludedItems || []), ...priorPrivacy.excluded, ...keptOfPage],
      sources: turnSources,
      ...(turnUnknownSince ? { unknownSince: turnUnknownSince } : {}),
      promptChars: effectivePrompt.length,
    });

    // Persist the turn's outboundId and flat sources immediately when the prompt is sent,
    // so even an early exit or interruption leaves full provenance on disk.
    await withArchiveLock(resolvedArchiveDir, 'summons', async () => {
      const latest = await getConversation(resolvedArchiveDir, thread.id);
      if (!latest) return;
      const idx = latest.turns.findIndex((t) => t.id === agentTurn.id);
      if (idx === -1) return;
      latest.turns[idx] = {
        ...latest.turns[idx],
        outboundId: outboundRecord.id,
        sources: turnSources,
        ...(turnUnknownSince ? { unknownSince: turnUnknownSince } : {}),
      };
      await saveThreadRecord(resolvedArchiveDir, latest);
    });

    if (typeof onEvent === 'function') {
      onEvent('started', {
        threadId: thread.id,
        turnId: agentTurn.id,
        agent,
        outboundId: outboundRecord.id,
      });
    }

    const fullPrompt = !explainSpec && !isQuick && rules.grant ? buildConversationPrompt({ ...question, project: true }) : basePrompt;

    let reportedModel = null;
    const askModel = (promptText, onChunk, quickFlag) => streamAgentReply({
      agent,
      prompt: promptText,
      rules,
      typed: effectivePrompt,
      archiveDir: resolvedArchiveDir,
      outboundId: outboundRecord.id,
      signal: controller.signal,
      onDelta: onChunk,
      onModel: (m) => { reportedModel = m; },
      useMcp: effectiveUseMcp,
      leftOutWorkId: safeKnowsCtx?.workId || anchorForPreview?.workId || null,
      model: effectiveModel,
      effort: effectiveEffort,
      quick: quickFlag,
      runner,
    });

    await askModel(fullPrompt, (chunk) => splitter.push(chunk), useQuickContext);

    let parsed = splitter.finish();
    if (isQuick) finishReadOnly(parsed);

    const validateActionList = async (rawActions) => {
      const supportedSet = Array.isArray(state?.supportedVerbs)
        ? new Set(state.supportedVerbs.filter((v) => typeof v === 'string'))
        : null;
      const isGraphPlace = resolvedPlace === 'graph' && resolvedGraph && GRAPH_IDS.includes(resolvedGraph);
      const scope = isGraphPlace && !rawActions.every((d) => d && SHELL_VERBS.has(d.verb)) ? 'graph' : 'shell';

      const allowedCandidates = [];
      const unsupportedRefused = [];
      for (let i = 0; i < rawActions.length; i++) {
        const d = rawActions[i];
        if (
          scope === 'shell' &&
          d &&
          typeof d.verb === 'string' &&
          WHEN_SUPPORTED.has(d.verb.trim()) &&
          !(supportedSet && supportedSet.has(d.verb.trim()))
        ) {
          unsupportedRefused.push({
            index: i,
            verb: d.verb.trim(),
            reason: `Verb "${d.verb.trim()}" is not advertised in state.supportedVerbs by this client.`,
          });
          continue;
        }
        allowedCandidates.push(d);
      }

      const needsArchive = allowedCandidates.some(
        (d) => d && typeof d.verb === 'string' && (ARCHIVE_REF_VERBS.has(d.verb) || (d.verb === 'library.pull' && Array.isArray(d.params?.ids)))
      );
      const archiveIndex = needsArchive ? await loadArchiveRefIndex(resolvedArchiveDir) : null;
      const val = allowedCandidates.length > 0
        ? validateDirectives(allowedCandidates, {
            scope,
            graph: scope === 'graph' ? resolvedGraph : null,
            agent,
            state: safeState,
            archiveIndex,
            unread: await unreadIn(resolvedArchiveDir, allowedCandidates),
          })
        : { valid: [], refused: [] };

      return {
        scope,
        valid: Array.isArray(val.valid) ? val.valid : [],
        refused: [...unsupportedRefused, ...(Array.isArray(val.refused) ? val.refused : [])],
      };
    };

    // Validate any emitted rearrangement directives.
    let validDirectives = [];
    let refusedDirectives = [];
    let arrangementRecord = null;
    if (effectiveAllowRearrange && parsed.do.length > 0) {
      let checked = await validateActionList(parsed.do);
      // If the agent had only the short verb list and its action was invalid, tell it clearly why and supply full details once.
      if (rearrangeDetail === 'short' && checked.valid.length === 0 && checked.refused.length > 0 && !controller.signal.aborted) {
        const feedback = checked.refused.map((r) => `- ${r.verb || '(missing verb)'}: ${r.reason}`).join('\n');
        let retryArchiveContext = archiveContext;
        if (!retryArchiveContext && clientAdvertisesArchiveVerbs) {
          retryArchiveContext = await buildArchivePromptContext(resolvedArchiveDir, {
            place: resolvedPlace,
            state: safeState,
            given: archiveLines,
            knowsCtx: safeKnowsCtx,
          });
          if (safeState.supportedVerbs.includes('draft.aim')) retryArchiveContext = `${retryArchiveContext}\nToday is ${dayOf(Date.now())}.`.trim();
        }
        if (retryArchiveContext && retryArchiveContext !== archiveContext) {
          const extra = collectFlatSources(resolvedArchiveDir, { archiveContext: retryArchiveContext }).sources;
          if (extra.length) turnSources = mergeSources(turnSources || [], extra);
        }
        const retryPrompt = buildConversationPrompt({
          ...question,
          ...(rules.grant ? { project: true } : {}),
          rearrangeDetail: 'full',
          archiveContext: retryArchiveContext,
          invalidActionFeedback: feedback,
        });
        const hadProse = Boolean(parsed.prose);
        const retrySplitter = createActionStreamSplitter((delta) => {
          if (!hadProse && typeof onEvent === 'function') {
            onEvent('delta', { threadId: thread.id, turnId: agentTurn.id, delta });
          }
        });
        try {
          await askModel(retryPrompt, (chunk) => retrySplitter.push(chunk), false);
          const retryParsed = retrySplitter.finish();
          if (retryParsed.do.length > 0) {
            const retryChecked = await validateActionList(retryParsed.do);
            if (retryChecked.valid.length > 0 || retryChecked.refused.length > 0) {
              checked = retryChecked;
              if (!parsed.prose && retryParsed.prose) parsed.prose = retryParsed.prose;
              parsed.do = retryParsed.do;
              parsed.raw = retryParsed.raw;
            }
          }
        } catch {
          // Keep the first answer intact; note only that the screen change could not be made.
          checked = {
            scope: checked.scope,
            valid: [],
            refused: checked.refused.map((r) => ({ ...r, reason: 'That change could not be made.' })),
          };
          if (!parsed.prose) {
            parsed.prose = 'That change could not be made.';
            if (typeof onEvent === 'function') {
              onEvent('delta', { threadId: thread.id, turnId: agentTurn.id, delta: parsed.prose });
            }
          }
        }
      }

      const ms = Date.now() - startedAt;
      validDirectives = checked.valid;
      refusedDirectives = checked.refused;

      if (validDirectives.length > 0 || refusedDirectives.length > 0) {
        arrangementRecord = await saveUnifiedArrangement(resolvedArchiveDir, {
          agent,
          place: resolvedPlace,
          graph: resolvedGraph,
          scope: checked.scope,
          request: effectivePrompt,
          raw: parsed.raw,
          say: parsed.prose,
          valid: validDirectives,
          refused: refusedDirectives,
          ms,
        });
        if (typeof onEvent === 'function') {
          onEvent('arrangement', {
            id: arrangementRecord.id,
            agent,
            scope: checked.scope,
            graph: resolvedGraph,
            say: parsed.prose,
            do: validDirectives,
            refused: refusedDirectives,
          });
        }
      }
    }
    const ms = Date.now() - startedAt;

    if (effectiveUseMcp && outboundRecord?.id) {
      const mcpSources = await collectMcpReadSources(resolvedArchiveDir, agent, outboundRecord.id);
      if (mcpSources.length) turnSources = mergeSources(turnSources || [], mcpSources);
    }

    // Persist "the story so far" with the book whenever an answer returned one (separate from visible prose),
    // carrying the flat source addresses of everything it was made from.
    let savedStory = null;
    if (!isQuick && safeKnowsCtx?.isBook && parsed.story) {
      const storyChapSources = (safeKnowsCtx.chaptersUpToHorizon || [])
        .map((c) => c?.id || c?.textId)
        .filter(Boolean)
        .map((cid) => ({ ref: cid, kind: 'text', workId: safeKnowsCtx.workId, textId: cid }));
      savedStory = await saveBookStory(resolvedArchiveDir, safeKnowsCtx.workId, {
        horizon: safeKnowsCtx.horizon,
        summary: parsed.story,
        agent,
        threadId: thread.id,
        sources: mergeSources(storyChapSources, turnSources || []),
        ...(turnUnknownSince ? { unknownSince: turnUnknownSince } : {}),
      }).catch(() => null);
    }

    // Apply any optional agent-own-memory actions (strictly scoped to `agent`, respecting privacy).
    let memoryResult = { applied: [], refused: [] };
    if (!explainSpec && !isQuick && parsed.memory.length > 0) {
      const exclusions = await exclusionsForAgents(resolvedArchiveDir);
      const archiveMap = exclusions.items.length > 0 ? await loadArchiveExclusionMap(resolvedArchiveDir) : null;
      const said = await yourWords(resolvedArchiveDir, thread, agentTurn);
      const where = [resolvedAnchor, ...(resolvedAnchor?.refs || []).slice(0, 12).map((ref) => ({ ref }))].filter((x) => typeof x?.ref === 'string' && x.ref);
      // All that the agent was given and has read, and all you said here: of that nothing goes into a note about a book.
      const read = useMcp || rules.grant ? await readWithTools(resolvedArchiveDir, agent, outboundRecord.id) : [];
      const told = !read || getAgentIsolation(agent).canReadLocalFiles ? null : [
        ...givenIn({ ...question, archiveLines }), givenAs(rules.text), ...read, givenAs([thread.turns.filter((t) => t.by === 'you').map((t) => t.text), (await listAboutYou(resolvedArchiveDir)).goes.map((e) => e.claim)]),
      ];
      memoryResult = await applyAgentMemoryActions(resolvedArchiveDir, agent, parsed.memory, exclusions, archiveMap, { said, where, told });
    } else if (parsed.parseError && /"memory"\s*:\s*\[\s*\{/.test(parsed.raw)) {
      memoryResult.refused.push({ action: /"action"\s*:\s*"(?:withdraw|retract)"/i.test(parsed.raw) ? 'withdraw' : null, reason: 'What the agent wrote could not be read.' });
    }
    if (useMcp) memoryResult.applied.unshift(...await memoryChangedByTools(resolvedArchiveDir, agent, outboundRecord.id));

    const doneAt = new Date().toISOString();
    const savedThread = await withArchiveLock(resolvedArchiveDir, 'summons', async () => {
      const latest = await getConversation(resolvedArchiveDir, thread.id);
      const idx = latest.turns.findIndex((t) => t.id === agentTurn.id);
      const existingSources = idx !== -1 && Array.isArray(latest.turns[idx]?.sources) ? latest.turns[idx].sources : [];
      const finalSources = mergeSources(existingSources, turnSources || []);
      const completedTurn = {
        ...agentTurn,
        text: parsed.prose,
        at: doneAt,
        status: 'done',
        outboundId: outboundRecord.id,
        sources: finalSources,
        ...(turnUnknownSince ? { unknownSince: turnUnknownSince } : {}),
        ...(reportedModel ? { model: reportedModel } : {}),
        ...(turnKnowsReceipt ? { knows: turnKnowsReceipt } : {}),
        ...(arrangementRecord ? { arrangementId: arrangementRecord.id } : {}),
        ...(validDirectives.length > 0 ? { directives: validDirectives } : {}),
        ...(refusedDirectives.length > 0 ? { refused: refusedDirectives } : {}),
        ...(memoryResult.applied.length > 0
          ? { memoryUpdates: memoryResult.applied.map((x) => ({ action: x.action, id: x.entry.id })) }
          : {}),
        // Its words may say that it was done.
        ...(memoryResult.refused.length > 0 ? { memoryRefused: memoryResult.refused } : {}),
      };
      if (idx !== -1) latest.turns[idx] = completedTurn;
      else latest.turns.push(completedTurn);

      // Update legacy compatibility fields (response[], followups[], residue).
      const firstAgentTurn = latest.turns.find((t) => t.by !== 'you' && t.status === 'done');
      if (firstAgentTurn?.model) latest.model = firstAgentTurn.model;
      const paras = splitParagraphs(firstAgentTurn ? firstAgentTurn.text : parsed.prose);
      latest.response = paras;
      latest.residue = {
        ...(latest.residue || {}),
        gloss: makeGloss(paras),
        crossrefs: Array.isArray(latest.residue?.crossrefs) ? latest.residue.crossrefs : [],
        memory: [
          ...new Set([
            ...(Array.isArray(latest.residue?.memory) ? latest.residue.memory : []),
            ...memoryResult.applied.map((x) => x.entry.id),
          ]),
        ],
      };
      latest.followups = latest.turns.slice(2).map((t) => ({
        who: t.by,
        text: t.text,
        at: t.at,
      }));
      if (askForCrux) {
        latest.crux = parsed.crux ? { text: parsed.crux, by: agent } : null;
      }
      if (safeKnowsCtx?.horizon) {
        const prevH = latest.horizon && Number.isInteger(latest.horizon.chapterIdx) && Number.isInteger(latest.horizon.blockIdx) ? latest.horizon : null;
        if (!prevH || safeKnowsCtx.horizon.chapterIdx > prevH.chapterIdx || (safeKnowsCtx.horizon.chapterIdx === prevH.chapterIdx && safeKnowsCtx.horizon.blockIdx > prevH.blockIdx)) {
          latest.horizon = safeKnowsCtx.horizon;
        }
      }
      if (explainSpec && explainCtx) {
        latest.kind = 'explain';
        latest.explain = {
          ...(latest.explain || {}),
          workId: explainCtx.workId,
          wholePage: explainSpec.wholePage,
          horizon: explainCtx.horizon,
          storyUpdated: Boolean(savedStory || latest.explain?.storyUpdated),
        };
      }
      latest.updatedAt = doneAt;
      await saveThreadRecord(resolvedArchiveDir, latest);
      return latest;
    });

    let finalThread = savedThread;
    if (blind && !skipCrux) {
      const otherAnswered = finalThread.turns.some((t) => t.by !== 'you' && t.by !== agent && t.status === 'done');
      if (otherAnswered) {
        try {
          const cruxRes = await computeCrux(resolvedArchiveDir, finalThread.id, {
            agent,
            runner,
            signal: controller.signal,
          });
          if (cruxRes?.thread) finalThread = cruxRes.thread;
        } catch {
          // Crux extraction is best-effort and must not fail the completed answer.
        }
      }
    }

    const finalTurn = finalThread.turns.find((t) => t.id === agentTurn.id);
    return {
      thread: finalThread,
      turn: finalTurn,
      route: answeredRoute(route, agent, effectiveModel, reportedModel),
      arrangement: arrangementRecord,
      do: validDirectives,
      refused: refusedDirectives,
      memoryUpdates: memoryResult.applied,
      memoryRefused: memoryResult.refused,
      outbound: outboundRecord,
      ...(turnKnowsReceipt ? { knows: turnKnowsReceipt } : {}),
      ...(explainSpec || savedStory ? { storyUpdated: Boolean(savedStory) } : {}),
      ms,
    };
  } catch (err) {
    const partial = splitter.finish();
    const isStopped = Boolean(err?.aborted || err?.errorCode === 'stopped' || controller.signal.aborted);
    const errAt = new Date().toISOString();
    const errorMessage = err?.message || String(err);
    const errorCode = err?.errorCode || (isStopped ? 'stopped' : 'cli_error');

    if (effectiveUseMcp && outboundRecord?.id) {
      const mcpSources = await collectMcpReadSources(resolvedArchiveDir, agent, outboundRecord.id).catch(() => []);
      if (mcpSources.length) turnSources = mergeSources(turnSources || [], mcpSources);
    }

    const savedThread = await withArchiveLock(resolvedArchiveDir, 'summons', async () => {
      const latest = await getConversation(resolvedArchiveDir, thread.id);
      const idx = latest.turns.findIndex((t) => t.id === agentTurn.id);
      const existingSources = idx !== -1 && Array.isArray(latest.turns[idx]?.sources) ? latest.turns[idx].sources : null;
      const finalSources = Array.isArray(turnSources) || existingSources
        ? mergeSources(existingSources || [], turnSources || [])
        : null;
      const failedTurn = {
        ...agentTurn,
        text: partial.prose || priorRetryText || '',
        at: errAt,
        status: isStopped ? 'stopped' : 'failed',
        error: errorMessage,
        errorCode,
        outboundId: outboundRecord?.id,
        ...(Array.isArray(finalSources) ? { sources: finalSources } : {}),
        ...(turnUnknownSince ? { unknownSince: turnUnknownSince } : {}),
      };
      if (idx !== -1) latest.turns[idx] = failedTurn;
      else latest.turns.push(failedTurn);
      latest.updatedAt = errAt;
      await saveThreadRecord(resolvedArchiveDir, latest);
      return latest;
    });

    const outErr = new Error(errorMessage);
    outErr.errorCode = errorCode;
    outErr.stopped = isStopped;
    outErr.thread = savedThread;
    outErr.turn = savedThread.turns.find((t) => t.id === agentTurn.id);
    outErr.statusCode = err?.statusCode || (isStopped ? 200 : 500);
    throw outErr;
  }
  } finally {
    if (reservedThreadId) activeRuns.delete(runKey(resolvedArchiveDir, reservedThreadId));
    externalSignal?.removeEventListener('abort', onExternalAbort);
  }
}

/**
 * Persist an ephemeral quick answer into summons/ when the reader clicks Keep,
 * so it stands in the margin as a note's neighbour marked by the agent's sign.
 */
export async function keepQuickAnswer(archiveDir, rawBody = {}) {
  const agent = normalizeAgentId(rawBody?.agent);
  if (!agent) throw httpError(400, 'Invalid agent.');
  const prompt = typeof rawBody?.prompt === 'string' ? rawBody.prompt.trim() : '';
  const response = typeof rawBody?.response === 'string' ? rawBody.response.trim() : '';
  if (!prompt || !response) throw httpError(400, 'Question and answer are required.');
  const model = typeof rawBody?.model === 'string' && rawBody.model.trim() ? sanitizeModelId(rawBody.model.trim()) : null;
  const resolvedAnchor = normalizeAnchorInput(rawBody?.anchor) || { ref: rawBody?.place || 'reader', quote: '' };
  const resolvedPlace = typeof rawBody?.place === 'string' && rawBody.place.trim() ? rawBody.place.trim() : 'reader';
  const resolvedArchiveDir = path.resolve(archiveDir);
  const nowIso = new Date().toISOString();
  const paras = splitParagraphs(response);
  // What it was told is found again by what went out for it, so that it is held back with that. Where nobody knows, it stays here.
  const sent = typeof rawBody?.outboundId === 'string' && (await listOutbound(resolvedArchiveDir, { agent, limit: 1000 })).find((r) => r.id === rawBody.outboundId);
  const ms = /^ms-[^/:]+/.exec(resolvedAnchor.ref || '')?.[0], after = sent ? sent.items.find((i) => i?.kind === 'after' && i.ref)?.ref : ms && `${ms}:after`;

  // Locate and verify the original quick transmission (whether or not the client passed outboundId)
  // so the kept answer carries its verified outboundId and full flat sources list.
  const promptHash = sha256Hex(prompt);
  const responseHash = sha256Hex(response);
  const anchorRef = resolvedAnchor?.ref || null;
  const requestedOutboundId = typeof rawBody?.outboundId === 'string' && rawBody.outboundId.trim() ? rawBody.outboundId.trim() : null;
  const ring = recentEphemeralQuick.get(resolvedArchiveDir) || [];

  let matched = null;
  if (requestedOutboundId) {
    const fromRing = [...ring].reverse().find((e) =>
      e.outboundId === requestedOutboundId && e.agent === agent && (!e.promptHash || e.promptHash === promptHash)
    );
    if (fromRing) {
      matched = fromRing;
    } else {
      const records = await listOutbound(resolvedArchiveDir, { all: true }).catch(() => []);
      const rec = records.find((r) =>
        r?.id === requestedOutboundId && r.agent === agent && (!r.promptHash || r.promptHash === promptHash)
      );
      if (rec) matched = rec;
    }
  }
  if (!matched) {
    matched = [...ring].reverse().find((e) =>
      e.agent === agent && e.promptHash === promptHash && e.responseHash === responseHash
    ) || [...ring].reverse().find((e) =>
      e.agent === agent && e.promptHash === promptHash && (!anchorRef || !e.anchorRef || e.anchorRef === anchorRef)
    ) || null;
  }
  if (!matched) {
    const records = await listOutbound(resolvedArchiveDir, { all: true }).catch(() => []);
    matched = records.find((r) =>
      r && r.purpose === 'quick' && r.agent === agent && r.promptHash === promptHash && (!anchorRef || !r.anchorRef || r.anchorRef === anchorRef)
    ) || null;
  }

  const humanSources = Array.isArray(matched?.humanSources) && matched.humanSources.length
    ? matched.humanSources
    : collectAnchorSources(resolvedArchiveDir, resolvedAnchor);
  const matchedOutboundId = matched ? (matched.outboundId || matched.id || null) : null;
  let answerSources = null;
  if (matched) {
    if (Array.isArray(matched.sources)) {
      answerSources = mergeSources(matched.sources, humanSources);
    } else if (Array.isArray(matched.items)) {
      answerSources = collectFlatSources(resolvedArchiveDir, {
        items: matched.items,
        anchor: resolvedAnchor,
        extraSources: humanSources,
      }).sources;
    }
  }

  return withArchiveLock(resolvedArchiveDir, 'summons', async () => {
    const id = await nextThreadId(resolvedArchiveDir);
    const thread = {
      id,
      date: todayIso(),
      createdAt: nowIso,
      updatedAt: nowIso,
      surface: normalizeSurface(resolvedPlace),
      place: resolvedPlace,
      agent,
      ...(model ? { model } : {}),
      participants: [agent],
      anchor: resolvedAnchor,
      prompt,
      response: paras,
      turns: [
        {
          id: 'turn-1',
          by: 'you',
          text: prompt,
          ...(compactTurnAnchor(resolvedAnchor) ? { anchor: compactTurnAnchor(resolvedAnchor) } : {}),
          sources: humanSources,
          at: nowIso,
          status: 'done',
        },
        {
          id: 'turn-2',
          by: agent,
          text: response,
          ...(model ? { model } : {}),
          ...((matchedOutboundId || sent?.id) ? { outboundId: matchedOutboundId || sent.id } : {}),
          ...(Array.isArray(answerSources) ? { sources: answerSources } : {}),
          ...(matched?.unknownSince ? { unknownSince: matched.unknownSince } : {}),
          ...(after ? { knows: { items: [{ kind: 'after', ref: after, ...(sent ? {} : { unknown: true }) }] } } : {}),
          at: nowIso,
          status: 'done',
        },
      ],
      crux: null,
      followups: [],
      residue: { gloss: makeGloss(paras), crossrefs: [], memory: [] },
    };
    await saveThreadRecord(resolvedArchiveDir, thread);
    return thread;
  });
}

const AGENT_DISPLAY_NAMES = { claude: 'Claude Code', codex: 'Codex', antigravity: 'Antigravity' };
const agentDisplayName = (by) => AGENT_DISPLAY_NAMES[by] || String(by || 'Agent');

function groupConversationExchanges(turns = []) {
  const out = [];
  let idx = 0;
  for (const t of turns) {
    idx += 1;
    if (!t) continue;
    if (t.by === 'you') {
      out.push({ asked: t, answers: [] });
    } else {
      if (!out.length) out.push({ asked: null, answers: [] });
      out[out.length - 1].answers.push({ ...t, _key: t.id || `idx-${idx}` });
    }
  }
  return out;
}

const lettersOnly = (s) => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

function noteBelongsToConversation(content, thread) {
  if (typeof content !== 'string' || !content.trim() || !thread) return false;
  const norm = content.replace(/\r\n?/g, '\n');
  if (thread.id && new RegExp(`(?:[?&#/=]|\\b)${thread.id}(?![0-9a-zA-Z_-])`, 'i').test(norm)) return true;
  const firstAsked = thread.turns?.find((t) => t?.by === 'you' && String(t.text || '').trim())?.text?.trim()
    || String(thread.prompt || '').trim();
  const firstDone = thread.turns?.find((t) => t && t.by !== 'you' && t.status === 'done' && String(t.text || '').trim())?.text?.trim()
    || (Array.isArray(thread.response) ? thread.response.join('\n\n').trim() : String(thread.response || '').trim());
  const headLetters = lettersOnly(firstDone).slice(0, 80);
  if (!headLetters) return false;
  if (firstAsked && !norm.includes('**' + firstAsked + '**')) return false;
  return lettersOnly(norm).includes(headLetters);
}

/**
 * Keep a conversation in Notes: one conversation is one note.
 * First call creates a note with all finished exchanges; subsequent calls add only newer
 * finished exchanges at the very end of that note, never altering anything the person wrote.
 * If the note was deleted/trashed or replaced by another note at the same path, creates a
 * new note with all finished exchanges.
 */
export async function keepConversationAsNote(archiveDir, id, rawBody = {}) {
  const cleanId = typeof id === 'string' ? id.trim().toLowerCase() : '';
  if (!/^s-\d+$/.test(cleanId)) {
    throw httpError(404, `Conversation "${id}" not found.`);
  }
  const resolvedArchiveDir = path.resolve(archiveDir);
  return withArchiveLock(resolvedArchiveDir, 'summons', async () => {
    const thread = await getConversation(resolvedArchiveDir, cleanId);
    if (!thread) throw httpError(404, `Conversation "${id}" not found.`);
    const exs = groupConversationExchanges(thread.turns);
    const doneTurns = exs.flatMap((x) => x.answers.filter((t) => t.status === 'done' && String(t.text || '').trim()));
    if (!doneTurns.length) {
      throw httpError(400, 'No finished answer to keep.');
    }
    const allDoneIds = doneTurns.map((t) => t._key);
    const prev = thread.keptNote && typeof thread.keptNote === 'object' ? thread.keptNote : null;
    let existing = null;
    if (prev?.path) {
      const cand = await getNote(resolvedArchiveDir, prev.path).catch(() => null);
      if (cand && noteBelongsToConversation(cand.content, thread)) existing = cand;
    }

    if (existing) {
      const prevSet = new Set(Array.isArray(prev.keptTurnIds) ? prev.keptTurnIds : []);
      const newBlocks = [];
      for (const ex of exs) {
        const done = ex.answers.filter((t) => t.status === 'done' && String(t.text || '').trim());
        if (!done.length) continue;
        const fresh = done.filter((t) => !prevSet.has(t._key));
        if (!fresh.length) continue;
        const hadSome = done.some((t) => prevSet.has(t._key));
        const parts = [];
        if (!hadSome && ex.asked?.text?.trim()) parts.push('**' + ex.asked.text.trim() + '**');
        for (const t of fresh) parts.push(t.text.trim() + '\n\n— ' + agentDisplayName(t.by));
        newBlocks.push(parts.join('\n\n'));
      }
      if (!newBlocks.length) {
        return { note: existing, conversation: thread, created: false, updated: false };
      }
      const newerText = newBlocks.join('\n\n');
      const eol = existing.content.includes('\r\n') ? '\r\n' : '\n';
      const insertBlock = eol === '\r\n' ? newerText.replace(/\r?\n/g, '\r\n') : newerText;
      const trimmedEnd = existing.content.replace(/(?:\r?\n)+$/, '');
      const nextContent = trimmedEnd ? trimmedEnd + eol + eol + insertBlock + eol : insertBlock + eol;
      const saved = await saveNote(resolvedArchiveDir, existing.path, nextContent, { expectedRev: existing.rev });
      thread.keptNote = {
        path: saved.path,
        keptTurnIds: allDoneIds,
      };
      await saveThreadRecord(resolvedArchiveDir, thread);
      return { note: saved, conversation: thread, created: false, updated: true };
    }

    const rawSource = typeof rawBody?.source === 'string' && rawBody.source.trim()
      ? rawBody.source.trim()
      : 'Reading';
    const cleanSource = rawSource.replace(/[<>:"/\\|?*#^\[\]\x00-\x1f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 64) || 'Reading';
    const base = 'Answer — ' + cleanSource;
    const quote = typeof rawBody?.quote === 'string' ? rawBody.quote.trim() : String(thread.anchor?.quote || '').trim();
    const link = typeof rawBody?.link === 'string' ? rawBody.link.trim() : '';
    const exchangeBlocks = [];
    for (const ex of exs) {
      const done = ex.answers.filter((t) => t.status === 'done' && String(t.text || '').trim());
      if (!done.length) continue;
      const parts = [];
      if (ex.asked?.text?.trim()) parts.push('**' + ex.asked.text.trim() + '**');
      for (const t of done) parts.push(t.text.trim() + '\n\n— ' + agentDisplayName(t.by));
      exchangeBlocks.push(parts.join('\n\n'));
    }
    const blocks = [];
    if (quote) blocks.push('> ' + quote.replace(/\n/g, '\n> '));
    blocks.push(...exchangeBlocks);
    if (link) blocks.push(link);
    const content = blocks.filter(Boolean).join('\n\n');

    let created = null;
    for (let n = 1; n <= 50; n += 1) {
      const title = n === 1 ? base : `${base} (${n})`;
      try {
        created = await makeNote(resolvedArchiveDir, { title, content });
        break;
      } catch (err) {
        if (err?.statusCode !== 409) throw err;
      }
    }
    if (!created) {
      created = await makeNote(resolvedArchiveDir, { title: `${base} (${Date.now().toString(36)})`, content });
    }
    thread.keptNote = {
      path: created.path,
      keptTurnIds: allDoneIds,
    };
    await saveThreadRecord(resolvedArchiveDir, thread);
    return { note: created, conversation: thread, created: true, updated: false };
  });
}
